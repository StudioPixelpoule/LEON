/**
 * HeroSection - Film à la une en plein écran
 * Avec lecture automatique de la bande-annonce en fond
 */

'use client'

import { useState, useEffect, useRef } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import type { Media } from '@/lib/supabase'
import TrailerPlayer, { TrailerPlayerRef, IconVolumeOff, IconVolumeOn } from '@/components/TrailerPlayer/TrailerPlayer'
import { formatRating } from '@/lib/media-format'
import { useFitTitle } from './useFitTitle'
import styles from './HeroSection.module.css'

// Type partiel pour accepter Media et GroupedMedia
type HeroMovie = Pick<Media, 'id' | 'title' | 'overview' | 'backdrop_url' | 'poster_url' | 'rating' | 'year' | 'genres' | 'formatted_runtime'> & {
  trailerKey?: string | null // ID YouTube du trailer
}

// The synopsis opens with its first sentence brighter than the rest (mock-up).
// Splits after the first sentence end followed by a space; one part if none.
function splitLeadSentence(text: string): [string, string] {
  const match = text.match(/^([\s\S]+?[.!?…])\s+([\s\S]+)$/)
  return match ? [match[1], match[2]] : [text, '']
}

type HeroSectionProps = {
  movie: HeroMovie
  onPlayClick?: () => void
  onInfoClick: () => void
  showPlayButton?: boolean
  forceMute?: boolean // Forcer le mute quand une modal est ouverte
}

export default function HeroSection({ movie, onPlayClick, onInfoClick, showPlayButton = true, forceMute = false }: HeroSectionProps) {
  const backdropUrl = movie.backdrop_url || movie.poster_url || '/placeholder-backdrop.png'
  const backdropKind = movie.backdrop_url ? 'backdrop' : 'poster'
  const [showOverview, setShowOverview] = useState(true)
  const [trailerEnded, setTrailerEnded] = useState(false)
  const [trailerMuted, setTrailerMuted] = useState(true) // 🔊 État du son
  const trailerRef = useRef<TrailerPlayerRef>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  useFitTitle(titleRef, movie.title)
  const [overviewLead, overviewRest] = movie.overview ? splitLeadSentence(movie.overview) : ['', '']
  
  useEffect(() => {
    // Masquer le synopsis après 8 secondes (plus long si trailer)
    const timer = setTimeout(() => {
      setShowOverview(false)
    }, movie.trailerKey ? 8000 : 5000)
    
    return () => clearTimeout(timer)
  }, [movie.id, movie.trailerKey])

  // Reset quand le film change
  useEffect(() => {
    setTrailerEnded(false)
  }, [movie.id])

  // 🔇 Forcer le mute quand forceMute devient true (modal ouverte)
  useEffect(() => {
    if (forceMute && trailerRef.current) {
      trailerRef.current.mute()
      setTrailerMuted(true)
    }
  }, [forceMute])
  
  return (
    <section className={styles.hero}>
      {/* 🎬 Trailer auto-play ou image de fond */}
      {movie.trailerKey && !trailerEnded ? (
        <TrailerPlayer
          ref={trailerRef}
          youtubeKey={movie.trailerKey}
          backdropUrl={backdropUrl}
          backdropKind={backdropKind}
          onEnded={() => setTrailerEnded(true)}
          className={styles.trailerContainer}
          showMuteButton={false}
          onMuteChange={setTrailerMuted}
        />
      ) : (
        <div className={styles.backdrop}>
          <TmdbImage
            src={backdropUrl}
            kind={backdropKind}
            sizes={IMAGE_SIZES.fullBleed}
            alt=""
            fill
            style={{ objectFit: 'cover' }}
            priority
          />
        </div>
      )}
      
      <div className={styles.overlay}>
        <div className={styles.content}>
          <h1 ref={titleRef} className={styles.title}>{movie.title}</h1>

          <div className={styles.meta}>
            {movie.year && <span>{movie.year}</span>}
            {movie.formatted_runtime && (
              <>
                <span className={styles.separator} aria-hidden="true">·</span>
                <span>{movie.formatted_runtime}</span>
              </>
            )}
            {movie.rating && (
              <>
                <span className={styles.separator} aria-hidden="true">·</span>
                <span className={styles.rating}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z"/>
                  </svg>
                  {formatRating(movie.rating)}/10
                </span>
              </>
            )}
          </div>

          {overviewLead && (
            <p className={`${styles.overview} ${!showOverview ? styles.overviewHidden : ''}`}>
              <span className={styles.overviewLead}>{overviewLead}</span>
              {overviewRest && <> {overviewRest}</>}
            </p>
          )}

          <div className={styles.actions}>
            {showPlayButton && onPlayClick && (
              <button className={styles.playButton} onClick={onPlayClick}>
                {/* Rust play triangle: one of the two rust marks of the identity */}
                <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
                  <path d="M0 0l10 6-10 6z" className={styles.playIcon} />
                </svg>
                Lire
              </button>
            )}
            <button className={styles.infoButton} onClick={onInfoClick}>
              Plus d&apos;infos
            </button>
            {/* 🔊 Bouton son - à droite de Plus d'infos */}
            {movie.trailerKey && !trailerEnded && (
              <button
                className={styles.muteButton}
                onClick={() => trailerRef.current?.toggleMute()}
                aria-label={trailerMuted ? 'Activer le son' : 'Couper le son'}
              >
                {trailerMuted ? <IconVolumeOff /> : <IconVolumeOn />}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}


