/**
 * Building blocks of the film and series sheets (FRONT-4): the window over the
 * catalogue, its top (picture or trailer, title, actions), its facts and its
 * cast. MovieModalWithTV and SeriesModal assemble them; the behaviour of the
 * window (Escape, Back, focus, frozen page) lives in useSheetDialog.
 */

'use client'

import { forwardRef, Fragment, type ReactNode, type RefObject } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import TrailerPlayer, { IconVolumeOff, IconVolumeOn, type TrailerPlayerRef } from '@/components/TrailerPlayer/TrailerPlayer'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import type { TmdbImageKind } from '@/lib/images/tmdb-image'
import { formatRating, splitLeadSentence } from '@/lib/media-format'
import styles from './Sheet.module.css'

// --- Window ---

interface SheetFrameProps {
  /** id of the sheet's title (its accessible name) */
  titleId?: string
  /** Accessible name when the window has no title yet (loading, error) */
  label?: string
  onClose: () => void
  children: ReactNode
}

/**
 * The page-coloured veil and the window. A click on the veil closes the sheet;
 * the window itself (tabIndex -1) holds the focus only when nothing in it can.
 */
export const SheetFrame = forwardRef<HTMLDivElement, SheetFrameProps>(function SheetFrame(
  { titleId, label, onClose, children },
  ref,
) {
  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        ref={ref}
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-label={titleId ? undefined : label}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
})

// --- Top ---

interface SheetHeroMediaProps {
  trailerKey: string | null
  trailerEnded: boolean
  trailerRef: RefObject<TrailerPlayerRef>
  onTrailerEnded: () => void
  onMuteChange: (muted: boolean) => void
  /** Backdrop, else the poster; nothing at all leaves the dark placeholder */
  imageUrl: string | null
  imageKind: Extract<TmdbImageKind, 'backdrop' | 'poster'>
}

/** The trailer while it plays (shared player, unchanged), else the picture */
export function SheetHeroMedia({
  trailerKey,
  trailerEnded,
  trailerRef,
  onTrailerEnded,
  onMuteChange,
  imageUrl,
  imageKind,
}: SheetHeroMediaProps) {
  return (
    <div className={styles.heroMedia}>
      {trailerKey && !trailerEnded ? (
        <TrailerPlayer
          ref={trailerRef}
          youtubeKey={trailerKey}
          backdropUrl={imageUrl ?? '/placeholder-backdrop.png'}
          backdropKind={imageKind}
          backdropSizes={IMAGE_SIZES.modalHero}
          onEnded={onTrailerEnded}
          className={styles.trailer}
          showMuteButton={false}
          onMuteChange={onMuteChange}
        />
      ) : imageUrl && (
        <TmdbImage
          src={imageUrl}
          kind={imageKind}
          sizes={IMAGE_SIZES.modalHero}
          alt=""
          fill
          style={{ objectFit: 'cover' }}
        />
      )}
    </div>
  )
}

interface SheetHeroProps {
  media: ReactNode
  title: string
  titleId: string
  /** Shown under the title (original title) */
  subtitle?: string | null
  /** Play, « Ma liste », sound */
  actions: ReactNode
  onClose: () => void
}

export function SheetHero({ media, title, titleId, subtitle, actions, onClose }: SheetHeroProps) {
  return (
    <div className={styles.hero}>
      {media}
      <button type="button" className={styles.close} onClick={onClose} aria-label="Fermer">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
      <div className={styles.heroContent}>
        <h1 id={titleId} className={styles.title}>{title}</h1>
        {subtitle && <p className={styles.originalTitle}>{subtitle}</p>}
        <div className={styles.actions}>{actions}</div>
      </div>
    </div>
  )
}

interface SheetPlayButtonProps {
  label: string
  /** Secondary words after the label (« S1E3 ») */
  detail?: string
  onClick: () => void
}

/** Light pill with the rust triangle; the sheet selects it first when it opens */
export function SheetPlayButton({ label, detail, onClick }: SheetPlayButtonProps) {
  return (
    // data-sheet-autofocus: useSheetDialog selects it first
    <button type="button" className={styles.playButton} onClick={onClick} data-sheet-autofocus="">
      <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
        <path d="M0 0l10 6-10 6z" className={styles.playIcon} />
      </svg>
      {label}
      {detail && <span className={styles.playDetail}>{detail}</span>}
    </button>
  )
}

interface SheetSoundButtonProps {
  muted: boolean
  onToggle: () => void
}

export function SheetSoundButton({ muted, onToggle }: SheetSoundButtonProps) {
  return (
    <button
      type="button"
      className={styles.soundButton}
      onClick={onToggle}
      aria-label={muted ? 'Activer le son' : 'Couper le son'}
    >
      {muted ? <IconVolumeOff /> : <IconVolumeOn />}
    </button>
  )
}

// --- Facts ---

export interface SheetCredit {
  label: string
  value: string
}

interface SheetFactsProps {
  /** Year, runtime, number of seasons...: joined by « · » */
  meta: string[]
  /** TMDB rating out of 10, shown as « 7,0/10 »; nothing when absent */
  rating: number | null
  overview: string | null
  /** « Réalisation », « Création », « Genres »: entries without a value are left out */
  credits: SheetCredit[]
}

export function SheetFacts({ meta, rating, overview, credits }: SheetFactsProps) {
  const [overviewLead, overviewRest] = overview ? splitLeadSentence(overview) : ['', '']
  const shownCredits = credits.filter((credit) => credit.value)
  const metaItems: ReactNode[] = meta.map((item) => <span key={item}>{item}</span>)
  if (rating) {
    metaItems.push(
      <span key="rating" className={styles.rating}>
        <StarIcon />
        {formatRating(rating)}/10
      </span>,
    )
  }

  return (
    <div className={styles.body}>
      <div className={styles.facts}>
        {metaItems.length > 0 && (
          <p className={styles.meta}>
            {metaItems.map((item, index) => (
              <Fragment key={index}>
                {index > 0 && <span className={styles.separator} aria-hidden="true">·</span>}
                {item}
              </Fragment>
            ))}
          </p>
        )}
        {(overviewLead || overviewRest) && (
          <p className={styles.overview}>
            {overviewLead && <span className={styles.overviewLead}>{overviewLead}</span>}
            {overviewLead && overviewRest && ' '}
            {overviewRest}
          </p>
        )}
      </div>
      {shownCredits.length > 0 && (
        <dl className={styles.credits}>
          {shownCredits.map((credit) => (
            <div key={credit.label}>
              <dt className={styles.creditLabel}>{credit.label} :</dt>
              <dd className={styles.creditValue}>{credit.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

function StarIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
    </svg>
  )
}

// --- Sections ---

interface SheetSectionProps {
  title: string
  children: ReactNode
}

export function SheetSection({ title, children }: SheetSectionProps) {
  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {children}
    </section>
  )
}

export interface SheetCastMember {
  name: string
  character?: string | null
  /** TMDB profile path (/abc.jpg) */
  profile_path?: string | null
}

export function SheetCast({ cast }: { cast: SheetCastMember[] }) {
  if (cast.length === 0) return null
  return (
    <SheetSection title="Distribution">
      <ul className={styles.castList} tabIndex={0} aria-label="Distribution">
        {cast.map((actor, index) => (
          <li key={`${actor.name}-${index}`} className={styles.castItem}>
            <div className={styles.castPhoto}>
              {actor.profile_path && (
                <TmdbImage
                  src={`https://image.tmdb.org/t/p/w185${actor.profile_path}`}
                  kind="profile"
                  sizes={IMAGE_SIZES.castPhoto}
                  alt=""
                  fill
                  style={{ objectFit: 'cover' }}
                />
              )}
            </div>
            <p className={styles.castName}>{actor.name}</p>
            {actor.character && (
              <p className={styles.castRole} title={actor.character}>{actor.character}</p>
            )}
          </li>
        ))}
      </ul>
    </SheetSection>
  )
}
