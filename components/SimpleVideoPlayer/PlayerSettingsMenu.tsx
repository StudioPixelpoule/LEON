/**
 * PlayerSettingsMenu - Menu de reglages du lecteur video
 * Contient les sections Audio, Sous-titres, Synchronisation et OpenSubtitles
 *
 * Each choice is a button (keyboard and TV remote), the chosen one marked by a
 * check and aria-pressed.
 */

'use client'

import { memo, RefObject } from 'react'
import { Check, LoaderCircle } from 'lucide-react'
import menuStyles from './SettingsMenu.module.css'
import type { AudioTrack, SubtitleTrack } from './types'

interface PlayerSettingsMenuProps {
  // Audio
  audioTracks: AudioTrack[]
  selectedAudio: number
  onAudioChange: (track: AudioTrack, idx: number) => void
  // Sous-titres
  subtitleTracks: SubtitleTrack[]
  selectedSubtitle: number | null
  onSubtitleChange: (idx: number | null) => void
  // Synchronisation
  subtitleOffset: number
  onSubtitleOffsetChange: (delta: number) => void
  onSubtitleOffsetReset: () => void
  // OpenSubtitles
  isDownloadingSubtitles: boolean
  onDownloadSubtitles: () => void
  // Ref
  menuRef: RefObject<HTMLDivElement>
}

interface SettingsChoiceProps {
  title: string
  subtitle?: string
  chosen: boolean
  onSelect: () => void
}

/** One line of a list of choices: its label, and a check when chosen */
function SettingsChoice({ title, subtitle, chosen, onSelect }: SettingsChoiceProps) {
  return (
    <button
      type="button"
      className={`${menuStyles.settingsOption} ${chosen ? menuStyles.active : ''}`}
      aria-pressed={chosen}
      onClick={onSelect}
    >
      <span className={menuStyles.settingsOptionInfo}>
        <span className={menuStyles.settingsOptionTitle}>{title}</span>
        {subtitle && <span className={menuStyles.settingsOptionSubtitle}>{subtitle}</span>}
      </span>
      {chosen && (
        <Check className={menuStyles.settingsCheckmark} size={18} strokeWidth={1.5} aria-hidden="true" />
      )}
    </button>
  )
}

/**
 * Menu de reglages : pistes audio, sous-titres, synchronisation, OpenSubtitles
 */
const PlayerSettingsMenu = memo(function PlayerSettingsMenu({
  audioTracks,
  selectedAudio,
  onAudioChange,
  subtitleTracks,
  selectedSubtitle,
  onSubtitleChange,
  subtitleOffset,
  onSubtitleOffsetChange,
  onSubtitleOffsetReset,
  isDownloadingSubtitles,
  onDownloadSubtitles,
  menuRef
}: PlayerSettingsMenuProps) {
  const hasDownloadedSubtitles = subtitleTracks.some(t => t.isDownloaded)

  return (
    <div ref={menuRef} id="player-settings-menu" className={menuStyles.settingsMenu}>
      {/* Audio */}
      {audioTracks.length > 0 && (
        <div className={menuStyles.settingsSection} role="group" aria-labelledby="player-settings-audio">
          <p id="player-settings-audio" className={menuStyles.settingsSectionTitle}>Audio</p>
          {audioTracks.map((track, idx) => (
            <SettingsChoice
              key={`audio-${track.index}`}
              title={track.language || `Piste ${idx + 1}`}
              subtitle={track.title}
              chosen={selectedAudio === idx}
              onSelect={() => onAudioChange(track, idx)}
            />
          ))}
        </div>
      )}

      {/* Sous-titres */}
      <div className={menuStyles.settingsSection} role="group" aria-labelledby="player-settings-subtitles">
        <p id="player-settings-subtitles" className={menuStyles.settingsSectionTitle}>Sous-titres</p>

        <SettingsChoice
          title="Désactivés"
          chosen={selectedSubtitle === null}
          onSelect={() => onSubtitleChange(null)}
        />

        {/* Sous-titres integres */}
        {subtitleTracks.map((track, idx) => (
          <SettingsChoice
            key={`sub-${track.index}`}
            title={track.language || `Sous-titre ${idx + 1}`}
            subtitle={track.title}
            chosen={selectedSubtitle === idx}
            onSelect={() => onSubtitleChange(idx)}
          />
        ))}

        {/* Controle de synchronisation des sous-titres telecharges */}
        {hasDownloadedSubtitles && selectedSubtitle !== null && (
          <div className={menuStyles.syncSection} role="group" aria-labelledby="player-settings-sync">
            <p id="player-settings-sync" className={menuStyles.settingsSectionTitle}>Synchronisation</p>
            <div className={menuStyles.syncControls}>
              {/* Controles fins (+-0.5s) */}
              <div className={menuStyles.syncRow}>
                <button type="button" className={menuStyles.syncButton} onClick={() => onSubtitleOffsetChange(-0.5)}>
                  -0.5s
                </button>
                <span className={menuStyles.syncValue} aria-live="polite">
                  {subtitleOffset !== 0 ? `${subtitleOffset > 0 ? '+' : ''}${subtitleOffset.toFixed(1)}s` : 'Synchronisé'}
                </span>
                <button type="button" className={menuStyles.syncButton} onClick={() => onSubtitleOffsetChange(0.5)}>
                  +0.5s
                </button>
              </div>

              {/* Controles grossiers (+-5s) */}
              <div className={menuStyles.syncRow}>
                <button type="button" className={menuStyles.syncButton} onClick={() => onSubtitleOffsetChange(-5)}>
                  -5s
                </button>
                <span className={menuStyles.syncHint}>Ajustement grossier</span>
                <button type="button" className={menuStyles.syncButton} onClick={() => onSubtitleOffsetChange(5)}>
                  +5s
                </button>
              </div>

              {/* Bouton Reset */}
              {subtitleOffset !== 0 && (
                <button type="button" className={menuStyles.syncReset} onClick={onSubtitleOffsetReset}>
                  Réinitialiser
                </button>
              )}
            </div>
          </div>
        )}

        {/* Telecharger depuis OpenSubtitles */}
        <button
          type="button"
          className={`${menuStyles.settingsOption} ${isDownloadingSubtitles ? menuStyles.disabled : ''}`}
          onClick={onDownloadSubtitles}
          aria-busy={isDownloadingSubtitles || undefined}
        >
          <span className={menuStyles.settingsOptionInfo}>
            <span className={menuStyles.settingsOptionTitle}>
              {isDownloadingSubtitles ? 'Téléchargement...' : 'Télécharger depuis OpenSubtitles'}
            </span>
            <span className={menuStyles.settingsOptionSubtitle}>
              {isDownloadingSubtitles ? 'Recherche en cours...' : 'Français et Anglais'}
            </span>
          </span>
          {isDownloadingSubtitles && (
            <LoaderCircle
              className={`${menuStyles.settingsCheckmark} ${menuStyles.spinning}`}
              size={18}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )}
        </button>
      </div>

    </div>
  )
})

export default PlayerSettingsMenu
