/**
 * Exécution FFmpeg pour le pré-transcodage HLS
 * 
 * Fonctionnalités :
 * - Single-pass multi-output : vidéo + audios + sous-titres en une seule commande
 * - Détection framerate source + GOP dynamique
 * - Validation post-transcodage (segments, playlists, intégrité)
 * - Fallback séquentiel si le single-pass échoue
 * - HEVC + VAAPI: GPU decode first, CPU decode if it fails (video-paths.ts)
 * - PQ HDR + VAAPI: colours tone-mapped to SDR, OpenCL first, CPU if it fails
 */

import { spawn } from 'child_process'
import { promisify } from 'util'
import { exec } from 'child_process'
import { mkdir, readdir, readFile, writeFile, rm, unlink, stat } from 'fs/promises'
import path from 'path'
import { KEYFRAME_INTERVAL_SECONDS, SEGMENT_DURATION_SECONDS } from './types'
import type { TranscodeJob, StreamInfo, AudioInfoEntry } from './types'
import { detectHardwareCapabilities } from '../hardware-detection'
import { markAsTranscoded, syncTranscodedStatus } from './db-sync'
import { speedExcludingSuspension } from './playback-suspension'
import { FFmpegExitError, TranscodeAbortedError } from './errors'
import { isPqTransfer, runVideoPaths, selectVideoPaths } from './video-paths'
import type { VideoPath } from './video-paths'

export { TranscodeAbortedError } from './errors'

const execAsync = promisify(exec)

// ─── Utilitaires ────────────────────────────────────────────────────────────

/** Échapper les caractères spéciaux pour les commandes shell */
export function escapeFilePath(filepath: string): string {
  return filepath.replace(/'/g, "'\\''")
}

/** Détecter le codec vidéo source (pour savoir si HEVC) */
export async function detectVideoCodec(filepath: string): Promise<string> {
  try {
    const escapedPath = escapeFilePath(filepath)
    const { stdout } = await execAsync(
      `ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0 '${escapedPath}'`,
      { timeout: 30000 }
    )
    const codec = stdout.trim().toLowerCase().replace(/,+$/, '')
    console.log(`[TRANSCODE] Codec détecté: "${codec}" (raw: "${stdout.trim()}")`)
    return codec
  } catch (error) {
    console.error('[TRANSCODE] Erreur détection codec:', error)
    return 'unknown'
  }
}

/** What the pre-transcode needs to know about the first video stream's picture. */
export interface VideoFormat {
  /** Width in pixels (1080p cap). Undefined when unknown: the size is then kept. */
  width?: number
  /** ffprobe's color_transfer (e.g. "smpte2084" for PQ HDR). Undefined when unknown. */
  transfer?: string
}

/**
 * Parses `ffprobe -show_entries stream=width,color_transfer -of default=noprint_wrappers=1`
 * (one `key=value` per line). Anything unexpected is treated as unknown.
 */
export function parseVideoFormat(stdout: string): VideoFormat {
  const values = new Map<string, string>()
  for (const line of stdout.split(/\r?\n/)) {
    const separator = line.indexOf('=')
    if (separator <= 0) continue
    const key = line.slice(0, separator).trim()
    // First stream only: keep the first value seen for each key.
    if (!values.has(key)) values.set(key, line.slice(separator + 1).trim())
  }

  const rawWidth = values.get('width') ?? ''
  const width = /^\d+$/.test(rawWidth) ? parseInt(rawWidth, 10) : NaN
  const rawTransfer = (values.get('color_transfer') ?? '').toLowerCase()
  const transfer = /^[a-z0-9_-]+$/.test(rawTransfer) && rawTransfer !== 'unknown' ? rawTransfer : undefined

  return {
    width: Number.isFinite(width) && width > 0 ? width : undefined,
    transfer,
  }
}

/**
 * Width (for the 1080p cap) and transfer characteristic (for HDR tone mapping)
 * of the first video stream, read by a single ffprobe call. Each is undefined
 * when ffprobe fails or reports nothing usable: the size is then kept and the
 * file is not treated as HDR.
 */
export async function detectVideoFormat(filepath: string): Promise<VideoFormat> {
  let format: VideoFormat = {}
  let raw = ''
  try {
    const escapedPath = escapeFilePath(filepath)
    const { stdout } = await execAsync(
      `ffprobe -v error -select_streams v:0 -show_entries stream=width,color_transfer -of default=noprint_wrappers=1 '${escapedPath}'`,
      { timeout: 30000 }
    )
    raw = stdout.trim().replace(/\s+/g, ' ')
    format = parseVideoFormat(stdout)
  } catch (error) {
    console.warn('[TRANSCODE] Video format detection failed, size kept, not HDR:', error instanceof Error ? error.message : error)
    return {}
  }

  if (format.width === undefined) {
    console.warn(`[TRANSCODE] Source width unknown (raw: "${raw}"), size kept`)
  } else {
    console.log(`[TRANSCODE] Source width: ${format.width}px`)
  }
  if (isPqTransfer(format.transfer)) {
    console.log('[TRANSCODE] HDR source: PQ (smpte2084), colours will be tone-mapped to SDR BT.709')
  } else {
    console.log(`[TRANSCODE] Colour transfer: ${format.transfer ?? 'unknown'} (no tone mapping)`)
  }
  return format
}

/** Détecter le framerate source pour calculer le GOP dynamiquement */
export async function detectFramerate(filepath: string): Promise<number> {
  try {
    const escapedPath = escapeFilePath(filepath)
    const { stdout } = await execAsync(
      `ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 '${escapedPath}'`,
      { timeout: 30000 }
    )
    // r_frame_rate est au format "24000/1001" ou "25/1"
    const raw = stdout.trim().split(',')[0]
    const parts = raw.split('/')
    const fps = parts.length === 2 ? parseInt(parts[0]) / parseInt(parts[1]) : parseFloat(raw)

    if (isNaN(fps) || fps <= 0 || fps > 120) {
      console.warn(`[TRANSCODE] Framerate invalide: "${raw}", fallback 24fps`)
      return 24
    }

    const rounded = Math.round(fps * 100) / 100
    console.log(`[TRANSCODE] Framerate détecté: ${rounded}fps (raw: "${raw}")`)
    return rounded
  } catch (error) {
    console.warn('[TRANSCODE] Erreur détection framerate, fallback 24fps:', error)
    return 24
  }
}

// ─── Analyse des pistes ─────────────────────────────────────────────────────

/** Codecs sous-titres bitmap (non convertibles en WebVTT) */
const BITMAP_SUBTITLE_CODECS = [
  'hdmv_pgs_subtitle', 'pgssub', 'pgs',
  'dvd_subtitle', 'dvdsub', 'dvbsub',
  'xsub', 'vobsub'
]

/** Codecs/tags audio non décodables */
const INVALID_AUDIO_TAGS = ['enca', 'encv']
const INVALID_AUDIO_CODECS = ['none', 'unknown']

/**
 * Analyser un fichier pour obtenir les infos sur les pistes audio et sous-titres
 */
export async function probeStreams(filepath: string): Promise<StreamInfo> {
  try {
    const escapedPath = escapeFilePath(filepath)
    const { stdout } = await execAsync(
      `ffprobe -v quiet -print_format json -show_streams '${escapedPath}'`
    )
    const data = JSON.parse(stdout)
    const streams = data.streams || []

    const audios = streams
      .filter((s: Record<string, unknown>) => s.codec_type === 'audio')
      .filter((s: Record<string, unknown>) => {
        const tag = (((s.codec_tag_string as string) || '')).toLowerCase()
        const codec = (((s.codec_name as string) || '')).toLowerCase()

        if (INVALID_AUDIO_TAGS.includes(tag)) {
          const tags = s.tags as Record<string, string> | undefined
          console.log(`[TRANSCODE] Piste audio chiffrée ignorée: ${tags?.language || 'und'} (tag: ${tag})`)
          return false
        }

        if (!codec || INVALID_AUDIO_CODECS.includes(codec)) {
          const tags = s.tags as Record<string, string> | undefined
          console.log(`[TRANSCODE] Piste audio invalide ignorée: ${tags?.language || 'und'} (codec: ${codec || 'absent'})`)
          return false
        }

        if (s.channels === 0) {
          const tags = s.tags as Record<string, string> | undefined
          console.log(`[TRANSCODE] Piste audio vide ignorée: ${tags?.language || 'und'} (0 channels)`)
          return false
        }

        return true
      })
      .map((s: Record<string, unknown>, idx: number) => {
        const tags = s.tags as Record<string, string> | undefined
        return {
          index: idx,
          language: tags?.language || 'und',
          title: tags?.title
        }
      })

    const subtitles = streams
      .filter((s: Record<string, unknown>) => s.codec_type === 'subtitle')
      .filter((s: Record<string, unknown>) => {
        const codec = (((s.codec_name as string) || '')).toLowerCase()
        const isBitmap = BITMAP_SUBTITLE_CODECS.some(bc => codec.includes(bc))
        if (isBitmap) {
          const tags = s.tags as Record<string, string> | undefined
          console.log(`[TRANSCODE] Sous-titre bitmap ignoré: ${tags?.language || 'und'} (${codec})`)
        }
        return !isBitmap
      })
      .map((s: Record<string, unknown>, idx: number) => {
        const tags = s.tags as Record<string, string> | undefined
        return {
          index: idx,
          language: tags?.language || 'und',
          title: tags?.title,
          codec: s.codec_name as string
        }
      })

    return { audioCount: audios.length, subtitleCount: subtitles.length, audios, subtitles }
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error)
    console.error('[TRANSCODE] Erreur probe streams:', errorMsg)

    if (errorMsg.includes('Invalid data') || errorMsg.includes('EBML header') || errorMsg.includes('parsing failed')) {
      console.error('[TRANSCODE] FICHIER CORROMPU - impossible à transcoder')
      throw new Error('Fichier corrompu: ' + errorMsg.slice(0, 100))
    }

    return {
      audioCount: 1,
      subtitleCount: 0,
      audios: [{ index: 0, language: 'und', title: 'Audio' }],
      subtitles: []
    }
  }
}

// ─── Extraction sous-titres batch ───────────────────────────────────────────

/**
 * Extraire TOUS les sous-titres en une seule commande FFmpeg (batch)
 * Au lieu de N commandes séparées, une seule lecture du fichier source
 */
export async function extractSubtitlesBatch(
  filepath: string,
  outputDir: string,
  subtitles: Array<{ index: number; language: string; title?: string; codec: string }>
): Promise<void> {
  if (subtitles.length === 0) {
    console.log(`[TRANSCODE] Aucun sous-titre texte à extraire`)
    return
  }

  console.log(`[TRANSCODE] Extraction batch de ${subtitles.length} sous-titres texte...`)

  const escapedPath = escapeFilePath(filepath)
  const extractedSubs: Array<{ language: string; title?: string; file: string }> = []

  // Construire une seule commande FFmpeg avec tous les -map 0:s:X
  const args: string[] = ['-y', '-i', `'${escapedPath}'`]
  const outputFiles: Array<{ sub: typeof subtitles[0]; file: string }> = []

  for (const sub of subtitles) {
    const outputFile = path.join(outputDir, `sub_${sub.language}_${sub.index}.vtt`)
    args.push('-map', `0:s:${sub.index}`, '-c:s', 'webvtt', `"${outputFile}"`)
    outputFiles.push({ sub, file: `sub_${sub.language}_${sub.index}.vtt` })
  }

  try {
    await execAsync(`ffmpeg ${args.join(' ')}`, { timeout: 120000 })
    console.log(`[TRANSCODE] Extraction batch réussie: ${subtitles.length} sous-titres`)

    for (const { sub, file } of outputFiles) {
      extractedSubs.push({ language: sub.language, title: sub.title, file })
    }
  } catch (batchError) {
    console.warn(`[TRANSCODE] Extraction batch échouée, fallback individuel:`, batchError instanceof Error ? batchError.message.slice(0, 100) : batchError)

    // Fallback : extraction individuelle (robustesse)
    for (const { sub, file } of outputFiles) {
      const outputFile = path.join(outputDir, file)
      try {
        await execAsync(`ffmpeg -y -i '${escapedPath}' -map 0:s:${sub.index} -c:s webvtt "${outputFile}"`, { timeout: 60000 })
        console.log(`[TRANSCODE] Sous-titre extrait (individuel): ${sub.language}`)
        extractedSubs.push({ language: sub.language, title: sub.title, file })
      } catch {
        console.warn(`[TRANSCODE] Impossible d'extraire sous-titre ${sub.language} (${sub.codec}) - ignoré`)
      }
    }
  }

  if (extractedSubs.length > 0) {
    await writeFile(
      path.join(outputDir, 'subtitles.json'),
      JSON.stringify(extractedSubs, null, 2)
    )
    console.log(`[TRANSCODE] ${extractedSubs.length}/${subtitles.length} sous-titres extraits`)
  }
}

// ─── Playlist HLS ───────────────────────────────────────────────────────────

/**
 * Créer le master playlist HLS avec EXT-X-MEDIA pour chaque piste audio
 */
export function createMasterPlaylist(
  streamInfo: { audioCount: number; audios: Array<{ index: number; language: string; title?: string }> },
  audioInfo: AudioInfoEntry[]
): string {
  const lines: string[] = ['#EXTM3U', '#EXT-X-VERSION:6']

  if (audioInfo.length > 0) {
    for (const audio of audioInfo) {
      const defaultAttr = audio.isDefault ? 'YES' : 'NO'
      const name = audio.title || `Audio ${audio.index + 1}`
      const lang = audio.language || 'und'

      lines.push(
        `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="${name}",LANGUAGE="${lang}",DEFAULT=${defaultAttr},AUTOSELECT=YES,URI="${audio.playlist}"`
      )
    }

    lines.push('#EXT-X-STREAM-INF:BANDWIDTH=5000000,CODECS="avc1.640028,mp4a.40.2",AUDIO="audio"')
    lines.push('video.m3u8')
  } else {
    lines.push('#EXT-X-STREAM-INF:BANDWIDTH=5000000,CODECS="avc1.640028"')
    lines.push('video.m3u8')
  }

  return lines.join('\n')
}

// ─── Validation post-transcodage ────────────────────────────────────────────

/**
 * Valide l'intégrité du transcodage avant de créer .done
 * Retourne true si tout est correct, false sinon avec raison
 */
async function validateTranscodeResult(
  outputDir: string,
  audioInfo: AudioInfoEntry[]
): Promise<{ valid: boolean; reason?: string }> {
  try {
    // 1. Vérifier que video.m3u8 existe et contient #EXT-X-ENDLIST
    const videoPlaylistPath = path.join(outputDir, 'video.m3u8')
    let videoPlaylist: string
    try {
      videoPlaylist = await readFile(videoPlaylistPath, 'utf-8')
    } catch {
      return { valid: false, reason: 'video.m3u8 manquant' }
    }

    if (!videoPlaylist.includes('#EXT-X-ENDLIST')) {
      return { valid: false, reason: 'video.m3u8 ne contient pas #EXT-X-ENDLIST (transcodage incomplet)' }
    }

    // 2. Compter les segments vidéo référencés dans la playlist
    const videoSegmentRefs = videoPlaylist.match(/video_segment\d+\.ts/g) || []
    const expectedVideoSegments = videoSegmentRefs.length

    if (expectedVideoSegments === 0) {
      return { valid: false, reason: 'video.m3u8 ne référence aucun segment' }
    }

    // 3. Vérifier que tous les segments vidéo existent sur disque
    const files = await readdir(outputDir)
    const videoSegmentsOnDisk = files.filter(f => f.startsWith('video_segment') && f.endsWith('.ts'))

    if (videoSegmentsOnDisk.length < expectedVideoSegments) {
      return { 
        valid: false, 
        reason: `Segments vidéo manquants: ${videoSegmentsOnDisk.length}/${expectedVideoSegments} sur disque` 
      }
    }

    // 4. Vérifier chaque piste audio
    for (const audio of audioInfo) {
      const audioPlaylistPath = path.join(outputDir, audio.playlist)
      let audioPlaylist: string
      try {
        audioPlaylist = await readFile(audioPlaylistPath, 'utf-8')
      } catch {
        return { valid: false, reason: `${audio.playlist} manquant (piste audio ${audio.index})` }
      }

      if (!audioPlaylist.includes('#EXT-X-ENDLIST')) {
        return { valid: false, reason: `${audio.playlist} incomplet (pas de #EXT-X-ENDLIST)` }
      }

      const audioSegmentRefs = audioPlaylist.match(/audio_\d+_segment\d+\.ts/g) || []
      const audioSegmentsOnDisk = files.filter(f => f.startsWith(`audio_${audio.index}_segment`) && f.endsWith('.ts'))

      if (audioSegmentsOnDisk.length < audioSegmentRefs.length) {
        return { 
          valid: false, 
          reason: `Segments audio ${audio.index} manquants: ${audioSegmentsOnDisk.length}/${audioSegmentRefs.length}` 
        }
      }
    }

    // 5. Vérifier qu'un segment aléatoire a une taille > 0
    const randomSegment = videoSegmentsOnDisk[Math.floor(Math.random() * videoSegmentsOnDisk.length)]
    const segmentStat = await stat(path.join(outputDir, randomSegment))
    if (segmentStat.size === 0) {
      return { valid: false, reason: `Segment vide détecté: ${randomSegment}` }
    }

    console.log(`[TRANSCODE] ✅ Validation réussie: ${expectedVideoSegments} segments vidéo, ${audioInfo.length} pistes audio`)
    return { valid: true }
  } catch (error) {
    return { valid: false, reason: `Erreur validation: ${error instanceof Error ? error.message : error}` }
  }
}

// ─── Transcodage principal ──────────────────────────────────────────────────

/** Callbacks pour la gestion des processus actifs */
export interface TranscodeCallbacks {
  setActiveProcess: (jobId: string, process: ReturnType<typeof spawn>) => void
  /** True once the job was paused, stopped or cancelled: no further FFmpeg may start. */
  isAborted?: () => boolean
  /** Time the current FFmpeg process has spent frozen while somebody was watching. */
  getSuspendedMs?: () => number
  /**
   * Resolves once no manual pause holds the job (or once it is aborted). Awaited
   * before every FFmpeg pass, so a job paused during its analysis, or between
   * two passes, starts no FFmpeg while the pause lasts.
   */
  waitWhilePaused?: () => Promise<void>
}

/**
 * Transcoder un fichier complet (vidéo + audio + sous-titres + playlist master)
 * 
 * Stratégie : single-pass multi-output avec fallback séquentiel
 * 1. Tente une seule commande FFmpeg avec tous les outputs (vidéo + N audios)
 * 2. Si ça échoue, repasse en mode séquentiel (vidéo seule, puis audio un par un)
 *
 * When several decode paths exist (HEVC + VAAPI), every path but the last gets
 * one single-pass attempt; the last path runs steps 1 and 2 above.
 */
export async function transcodeFile(
  job: TranscodeJob,
  callbacks: TranscodeCallbacks
): Promise<void> {
  await mkdir(job.outputDir, { recursive: true })

  // Créer le fichier verrou .transcoding
  const transcodingLockPath = path.join(job.outputDir, '.transcoding')
  await writeFile(transcodingLockPath, new Date().toISOString())

  // Obtenir la durée du fichier
  const escapedFilePath = escapeFilePath(job.filepath)
  try {
    const { stdout } = await execAsync(
      `ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 '${escapedFilePath}'`
    )
    job.estimatedDuration = parseFloat(stdout.trim())
  } catch {
    job.estimatedDuration = 7200
    console.warn(`[TRANSCODE] Impossible d'obtenir la durée, estimation 2h`)
  }

  const hardware = await detectHardwareCapabilities()

  // Analyser le fichier
  const streamInfo = await probeStreams(job.filepath)
  console.log(`[TRANSCODE] Pistes détectées: ${streamInfo.audioCount} audio, ${streamInfo.subtitleCount} sous-titres`)

  // Détecter le framerate source pour GOP dynamique
  const fps = await detectFramerate(job.filepath)
  const gopSize = Math.round(fps * KEYFRAME_INTERVAL_SECONDS)
  const keyintMin = Math.round(fps)
  console.log(`[TRANSCODE] GOP dynamique: ${gopSize} frames (${fps}fps × ${KEYFRAME_INTERVAL_SECONDS}s), segments of ${SEGMENT_DURATION_SECONDS}s`)

  // Extraire les sous-titres en WebVTT (batch)
  if (streamInfo.subtitleCount > 0) {
    await extractSubtitlesBatch(job.filepath, job.outputDir, streamInfo.subtitles)
  }

  // Préparer les infos audio
  console.log(`[TRANSCODE] Mode DEMUXED: vidéo séparée + ${streamInfo.audioCount} audio séparés`)
  const audioInfo: AudioInfoEntry[] = streamInfo.audios.map((audio, idx) => ({
    index: idx,
    language: audio.language || 'und',
    title: audio.title || `Audio ${idx + 1}`,
    playlist: `audio_${idx}.m3u8`,
    isDefault: idx === 0
  }))

  if (streamInfo.audioCount > 0) {
    await writeFile(
      path.join(job.outputDir, 'audio_info.json'),
      JSON.stringify(audioInfo, null, 2)
    )
    console.log(`[TRANSCODE] audio_info.json créé avec ${audioInfo.length} pistes`)
  }

  // Decode paths in the order they are tried (HEVC + VAAPI: GPU decode first,
  // then CPU decode; PQ HDR: tone mapping on the GPU through OpenCL, then on
  // the CPU), with the 1080p cap for wider sources. See video-paths.ts.
  const sourceCodec = await detectVideoCodec(job.filepath)
  const sourceFormat = await detectVideoFormat(job.filepath)
  const videoPaths = selectVideoPaths({
    acceleration: hardware.acceleration,
    hardwareDecoderArgs: hardware.decoderArgs,
    sourceCodec,
    sourceWidth: sourceFormat.width,
    sourceTransfer: sourceFormat.transfer,
  })

  // Helper pour exécuter FFmpeg et suivre la progression
  const runFFmpeg = async (args: string[], label: string, progressWeight: number, progressOffset: number): Promise<void> => {
    // A manual pause holds the next FFmpeg back until it is lifted.
    await callbacks.waitWhilePaused?.()

    return new Promise((resolve, reject) => {
      // A killed FFmpeg looks like a failed pass: without this check the
      // sequential fallback would start a new FFmpeg for an interrupted job.
      if (callbacks.isAborted?.()) {
        reject(new TranscodeAbortedError())
        return
      }

      console.log(`[TRANSCODE] FFmpeg ${label}: nice -n 10 ffmpeg`, args.join(' ').slice(0, 300) + '...')

      // nice and ionice both exec the next command: this pid is FFmpeg's own,
      // so SIGSTOP/SIGCONT sent to this process reach FFmpeg.
      const spawnedAt = Date.now()
      const ffmpeg = spawn('nice', ['-n', '10', 'ionice', '-c', '2', '-n', '5', 'ffmpeg', ...args], {
        stdio: ['ignore', 'pipe', 'pipe']
      })

      callbacks.setActiveProcess(job.id, ffmpeg)
      job.pid = ffmpeg.pid

      // Rolling end of stderr: FFmpeg writes in small chunks, and the cause of
      // a failure usually sits a few lines above the last one.
      let lastError = ''

      ffmpeg.stderr?.on('data', (data) => {
        const message = data.toString()
        lastError = (lastError + message).slice(-2000)

        const timeMatch = message.match(/time=(\d+):(\d+):(\d+)\.(\d+)/)
        const speedMatch = message.match(/speed=\s*([\d.]+)x/)

        if (timeMatch) {
          const hours = parseInt(timeMatch[1])
          const minutes = parseInt(timeMatch[2])
          const seconds = parseInt(timeMatch[3])
          job.currentTime = hours * 3600 + minutes * 60 + seconds

          if (job.estimatedDuration && job.estimatedDuration > 0) {
            const passProgress = (job.currentTime / job.estimatedDuration) * 100
            job.progress = Math.min(99, progressOffset + (passProgress * progressWeight / 100))
          }
        }

        if (speedMatch) {
          // FFmpeg averages over wall-clock time, frozen time included.
          job.speed = speedExcludingSuspension(
            parseFloat(speedMatch[1]),
            Date.now() - spawnedAt,
            callbacks.getSuspendedMs?.() ?? 0
          )
        }
      })

      ffmpeg.on('close', (code) => {
        if (code === 0) {
          console.log(`[TRANSCODE] ${label} terminé`)
          resolve()
        } else {
          console.error(`[TRANSCODE] FFmpeg ${label} erreur (code ${code}):`)
          console.error(`[TRANSCODE] Dernière sortie: ${lastError.slice(-500)}`)
          reject(new FFmpegExitError(label, code, lastError.slice(-500)))
        }
      })

      ffmpeg.on('error', (err) => {
        reject(err)
      })
    })
  }

  // Arguments HLS communs
  const hlsArgs = (segmentPrefix: string, playlistName: string) => [
    '-f', 'hls',
    '-hls_time', String(SEGMENT_DURATION_SECONDS),
    '-hls_list_size', '0',
    '-hls_segment_type', 'mpegts',
    '-hls_flags', 'independent_segments',
    '-hls_segment_filename', path.join(job.outputDir, `${segmentPrefix}%d.ts`),
    '-hls_playlist_type', 'vod',
    '-start_number', '0',
    path.join(job.outputDir, playlistName)
  ]

  const hasAudio = streamInfo.audioCount > 0

  // Video output options shared by every command: only the decode side
  // (decoderArgs + filter) depends on the path.
  const videoOutputArgs = (videoPath: VideoPath) => [
    '-map_metadata', '-1',
    '-vf', videoPath.videoFilter,
    ...hardware.encoderArgs,
    '-g', String(gopSize),
    '-keyint_min', String(keyintMin),
    '-sc_threshold', '0',
    '-force_key_frames', `expr:gte(t,n_forced*${KEYFRAME_INTERVAL_SECONDS})`,
    ...hlsArgs('video_segment', 'video.m3u8'),
  ]

  const audioOutputArgs = (i: number) => [
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ac', '2',
    '-ar', '48000',
    ...hlsArgs(`audio_${i}_segment`, `audio_${i}.m3u8`),
  ]

  // Single-pass multi-output: video + every audio track in one command
  const buildSinglePassArgs = (videoPath: VideoPath) => {
    const args: string[] = [
      ...videoPath.decoderArgs,
      '-i', job.filepath,
      '-map', '0:v:0',
      ...videoOutputArgs(videoPath),
    ]
    for (let i = 0; i < streamInfo.audioCount; i++) {
      args.push('-map', `0:a:${i}`, ...audioOutputArgs(i))
    }
    return args
  }

  // Video alone (sequential fallback, or a file without audio)
  const buildVideoOnlyArgs = (videoPath: VideoPath) => [
    ...videoPath.decoderArgs,
    '-i', job.filepath,
    ...(hasAudio ? ['-map', '0:v:0', '-an'] : ['-map', '0:a?', '-map', '0:v:0']),
    ...videoOutputArgs(videoPath),
  ]

  const removePartialOutput = async () => {
    try {
      const partialFiles = await readdir(job.outputDir)
      for (const f of partialFiles) {
        if (f.endsWith('.ts') || f.endsWith('.m3u8')) {
          await unlink(path.join(job.outputDir, f)).catch(() => {})
        }
      }
    } catch { /* Ignore */ }
  }

  // Video pass, then one pass per audio track
  const runSequential = async (videoPath: VideoPath) => {
    console.log(`[TRANSCODE] Fallback séquentiel...`)

    const videoWeight = 70
    const audioWeight = 25 / streamInfo.audioCount

    await runFFmpeg(buildVideoOnlyArgs(videoPath), 'Vidéo (séquentiel)', videoWeight, 0)

    for (let i = 0; i < streamInfo.audioCount; i++) {
      const audioOffset = videoWeight + (i * audioWeight)
      const label = `Audio ${i + 1}/${streamInfo.audioCount} (séquentiel)`

      const audioArgs = [
        '-i', job.filepath,
        '-map', `0:a:${i}`,
        '-vn',
        '-map_metadata', '-1',
        ...audioOutputArgs(i),
      ]

      if (i === 0) {
        await runFFmpeg(audioArgs, label, audioWeight, audioOffset)
      } else {
        try {
          await runFFmpeg(audioArgs, label, audioWeight, audioOffset)
        } catch (audioError) {
          // An interrupted job must stop here, not go on without this track.
          if (callbacks.isAborted?.()) throw new TranscodeAbortedError()
          console.warn(`[TRANSCODE] ⚠️ Piste ${label} ignorée (non-fatale): ${audioError instanceof Error ? audioError.message : audioError}`)
          try {
            const audioFiles = await readdir(job.outputDir)
            for (const file of audioFiles) {
              if (file.startsWith(`audio_${i}_`) || file === `audio_${i}.m3u8`) {
                await unlink(path.join(job.outputDir, file))
              }
            }
          } catch { /* Ignore */ }

          try {
            const audioInfoPath = path.join(job.outputDir, 'audio_info.json')
            const audioInfoRaw = await readFile(audioInfoPath, 'utf-8')
            const audioInfoParsed = JSON.parse(audioInfoRaw)
            if (audioInfoParsed.tracks) {
              audioInfoParsed.tracks = audioInfoParsed.tracks.filter((_: unknown, idx: number) => idx !== i)
              await writeFile(audioInfoPath, JSON.stringify(audioInfoParsed, null, 2))
              console.log(`[TRANSCODE] audio_info.json mis à jour (piste ${i} retirée)`)
            }
          } catch { /* Ignore */ }
        }
      }
    }
  }

  /**
   * Converts video + audio with one decode path. A path that is not the last
   * one gets a single FFmpeg attempt; the last path keeps today's flow:
   * single-pass, then sequential fallback.
   */
  const runVideoPath = async (videoPath: VideoPath, isLast: boolean) => {
    if (!hasAudio) {
      console.log(`[TRANSCODE] Vidéo seule (pas d'audio)...`)
      await runFFmpeg(buildVideoOnlyArgs(videoPath), 'Vidéo (séquentiel)', 100, 0)
      return
    }

    console.log(`[TRANSCODE] 🚀 Tentative single-pass multi-output (vidéo + ${streamInfo.audioCount} audio)...`)
    try {
      await runFFmpeg(buildSinglePassArgs(videoPath), 'Single-pass multi-output', 95, 0)
      console.log(`[TRANSCODE] ✅ Single-pass réussi`)
      return
    } catch (singlePassError) {
      // Another path follows: runVideoPaths cleans up and decides.
      if (!isLast) throw singlePassError

      await removePartialOutput()

      // Killed on purpose: this is not a failed pass, and nothing must follow.
      if (callbacks.isAborted?.()) throw new TranscodeAbortedError()

      console.warn('[TRANSCODE] ⚠️ Single-pass échoué, passage en séquentiel:', singlePassError instanceof Error ? singlePassError.message.slice(0, 200) : singlePassError)
    }

    await runSequential(videoPath)
  }

  try {
    await runVideoPaths(videoPaths, {
      run: runVideoPath,
      cleanupPartialOutput: removePartialOutput,
      isAborted: () => callbacks.isAborted?.() ?? false,
    })

    if (callbacks.isAborted?.()) throw new TranscodeAbortedError()

    // ═══ MASTER PLAYLIST ═══
    console.log(`[TRANSCODE] Création du master playlist...`)
    const masterPlaylist = createMasterPlaylist(streamInfo, audioInfo)
    await writeFile(path.join(job.outputDir, 'playlist.m3u8'), masterPlaylist)
    console.log(`[TRANSCODE] Master playlist créé`)

    // ═══ VALIDATION POST-TRANSCODAGE ═══
    console.log(`[TRANSCODE] 🔍 Validation post-transcodage...`)
    const validation = await validateTranscodeResult(job.outputDir, audioInfo)

    if (!validation.valid) {
      console.error(`[TRANSCODE] ❌ Validation échouée: ${validation.reason}`)
      await rm(transcodingLockPath, { force: true })
      throw new Error(`Validation post-transcodage échouée: ${validation.reason}`)
    }

    // ═══ FINALISATION ═══
    // Supprimer le verrou et créer .done
    await rm(transcodingLockPath, { force: true })
    await writeFile(path.join(job.outputDir, '.done'), new Date().toISOString())

    // Marquer comme transcodé en BDD
    const marked = await markAsTranscoded(job.filepath)

    if (!marked) {
      console.warn(`[TRANSCODE] markAsTranscoded a échoué, lancement sync immédiat...`)
      await syncTranscodedStatus()
    }

  } catch (error) {
    try {
      await rm(transcodingLockPath, { force: true })
    } catch (rmError) {
      console.warn('[TRANSCODE] Erreur suppression lock erreur:', rmError instanceof Error ? rmError.message : rmError)
    }
    throw error
  }
}
