/**
 * Film sheet: a window over the catalogue (FRONT-4, Pixel Poule identity),
 * with the trailer or picture, « Lire », « Ma liste », the sound button, the
 * facts, the credits and the cast; « Lire » hands the screen to the player.
 * Series have their own sheet (components/SeriesModal): no page opens this one
 * with a series, so the series branch it once had was left out.
 */

'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { tmdbImageUrlAtCap } from '@/lib/images/tmdb-image'
import type { GroupedMedia } from '@/app/api/media/grouped/route'
import { extractYoutubeId } from '@/lib/youtube'
import SimpleVideoPlayer from '@/components/SimpleVideoPlayer/SimpleVideoPlayer'
import FavoriteButton from '@/components/FavoriteButton/FavoriteButton'
import type { TrailerPlayerRef } from '@/components/TrailerPlayer/TrailerPlayer'
import {
  SheetCast,
  SheetFacts,
  SheetFrame,
  SheetHero,
  SheetHeroMedia,
  SheetPlayButton,
  SheetSoundButton,
} from '@/components/Sheet/Sheet'
import { useSheetDialog } from '@/components/Sheet/useSheetDialog'
import { sessionFetch } from '@/lib/session-client'

type MovieModalProps = {
  movie: GroupedMedia
  onClose: () => void
  onPlayClick: (filepath: string) => void
  autoPlay?: boolean // Si true, lancer la lecture directement
}

/** Leading cast members shown (the catalogue sends their photo and role) */
const CAST_SHOWN = 8

export default function MovieModal({ movie, onClose, autoPlay = false }: MovieModalProps) {
  const [showPlayer, setShowPlayer] = useState(autoPlay) // Si autoPlay, ouvrir le lecteur directement
  const [trailerKey, setTrailerKey] = useState<string | null>(null) // 🎬 Trailer YouTube
  const [trailerEnded, setTrailerEnded] = useState(false)
  const [trailerMuted, setTrailerMuted] = useState(true) // 🔊 État du son du trailer
  const trailerRef = useRef<TrailerPlayerRef>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  const isPlaying = showPlayer && Boolean(movie.pcloud_fileid)
  useSheetDialog({ dialogRef, onClose, active: !isPlaying })

  // 🎬 Charger le trailer (priorité: BDD > TMDB)
  useEffect(() => {
    async function loadTrailer() {
      // 1. Utiliser le trailer stocké en BDD (modifiable par l'admin)
      if (movie.trailer_url) {
        const key = extractYoutubeId(movie.trailer_url)
        if (key) {
          setTrailerKey(key)
          return
        }
      }

      // 2. Fallback: TMDB
      if (!movie.tmdb_id) {
        setTrailerKey(null)
        return
      }

      try {
        const response = await sessionFetch(`/api/trailer?tmdb_id=${movie.tmdb_id}&type=movie`)
        const result = await response.json()

        if (result.success && result.trailer?.key) {
          console.log(`[MOVIE_MODAL] 🎬 Trailer TMDB pour ${movie.title}: ${result.trailer.key}`)
          setTrailerKey(result.trailer.key)
        } else {
          setTrailerKey(null)
        }
      } catch (error) {
        console.error('[MOVIE_MODAL] Erreur chargement trailer:', error)
        setTrailerKey(null)
      }
    }

    loadTrailer()
    setTrailerEnded(false)
  }, [movie.tmdb_id, movie.title, movie.trailer_url])

  const backdropKind = movie.backdrop_url ? 'backdrop' : 'poster'
  // Full-screen player poster, fetched directly from TMDB, at the largest size of its kind
  const playerPosterSource = movie.backdrop_url
    ? tmdbImageUrlAtCap(movie.backdrop_url, 'backdrop')
    : movie.poster_url
      ? tmdbImageUrlAtCap(movie.poster_url, 'poster')
      : null

  const cast = Array.isArray(movie.movie_cast) ? movie.movie_cast.slice(0, CAST_SHOWN) : []

  // Afficher le lecteur vidéo (tous formats via HLS)
  if (isPlaying) {
    // Déterminer l'URL selon le format
    const ext = movie.pcloud_fileid.toLowerCase().split('.').pop()
    const needsTranscode = ext === 'mkv' || ext === 'avi'

    const videoUrl = needsTranscode
      ? `/api/hls?path=${encodeURIComponent(movie.pcloud_fileid)}&playlist=true`
      : `/api/stream?path=${encodeURIComponent(movie.pcloud_fileid)}`

    // Utiliser SimpleVideoPlayer pour TOUS les formats (plus fiable)
    return (
      <SimpleVideoPlayer
        src={videoUrl}
        title={movie.title}
        subtitle={movie.year ? `Film · ${movie.year}` : 'Film'}
        poster={playerPosterSource ?? undefined}
        mediaId={movie.id}
        onClose={() => {
          setShowPlayer(false)
          onClose()
        }}
      />
    )
  }

  const directorName = typeof movie.director === 'string' ? movie.director : movie.director?.name ?? ''

  return (
    <SheetFrame ref={dialogRef} titleId={titleId} onClose={onClose}>
      <SheetHero
        title={movie.title}
        titleId={titleId}
        subtitle={movie.original_title && movie.original_title !== movie.title ? movie.original_title : null}
        onClose={onClose}
        media={
          <SheetHeroMedia
            trailerKey={trailerKey}
            trailerEnded={trailerEnded}
            trailerRef={trailerRef}
            onTrailerEnded={() => setTrailerEnded(true)}
            onMuteChange={setTrailerMuted}
            imageUrl={movie.backdrop_url || movie.poster_url}
            imageKind={backdropKind}
          />
        }
        actions={
          <>
            {movie.pcloud_fileid && (
              <SheetPlayButton
                label="Lire"
                onClick={() => {
                  console.log('[MOVIE_MODAL] 🎬 Lecture:', movie.title, movie.pcloud_fileid)
                  // Tous les formats → Lecteur web avec transcodage si nécessaire
                  setShowPlayer(true)
                }}
              />
            )}
            <FavoriteButton mediaId={movie.id} mediaType="movie" />
            {trailerKey && !trailerEnded && (
              <SheetSoundButton muted={trailerMuted} onToggle={() => trailerRef.current?.toggleMute()} />
            )}
          </>
        }
      />

      <SheetFacts
        meta={[
          movie.year ? String(movie.year) : '',
          movie.formatted_runtime ?? '',
        ].filter(Boolean)}
        rating={movie.rating}
        overview={movie.overview}
        credits={[
          { label: 'Réalisation', value: directorName },
          { label: 'Genres', value: (movie.genres ?? []).slice(0, 3).join(', ') },
        ]}
      />

      <SheetCast cast={cast} />
    </SheetFrame>
  )
}
