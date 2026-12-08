'use client'

import { useState, type ReactNode } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import {
  Tv,
  Film,
  X,
  RefreshCw,
  RotateCcw,
  ImageIcon
} from 'lucide-react'
import styles from './MediaDetailModal.module.css'
import { BackdropEditModal } from './BackdropEditModal'
import { useAdminDialog } from '../hooks/useAdminDialog'
import type { MediaItem } from '@/types/admin'
import type { ModalMode } from '../hooks/useMediaEdit'
import { sourceFilesLabel, type DeletePreviewReading } from '@/lib/admin-library'
import { countLabel } from '@/lib/admin-overview-text'

// ─── Types ───────────────────────────────────────────────────────────────────

interface MediaDetailModalProps {
  selectedMedia: MediaItem
  /** What deleting the media would remove, read before any deletion (null while it loads) */
  deletePreview: DeletePreviewReading | null
  modalMode: ModalMode
  setModalMode: (mode: ModalMode) => void
  editTitle: string
  setEditTitle: (value: string) => void
  editYear: string
  setEditYear: (value: string) => void
  editTmdbId: string
  setEditTmdbId: (value: string) => void
  editPosterUrl: string
  setEditPosterUrl: (value: string) => void
  editBackdropUrl: string
  setEditBackdropUrl: (value: string) => void
  editTrailerUrl: string
  setEditTrailerUrl: (value: string) => void
  saving: boolean
  deleteSourceFiles: boolean
  setDeleteSourceFiles: (value: boolean) => void
  handleSaveEdit: () => Promise<void>
  handleRefreshFromTmdb: () => Promise<void>
  /** "Supprimer": the screen closes the window and asks inside the page */
  handleDelete: () => void
  closeModal: () => void
  /** Extra section of the details tab, above the deletion zone (the "Générique" of a series, ADMIN-4C) */
  detailsExtra?: ReactNode
}

// ─── Composant ───────────────────────────────────────────────────────────────

/**
 * "Fiche" window of the Médiathèque: the details of a film or a series and
 * what deleting it would remove ("Détails"), its correction ("Modifier").
 */
export function MediaDetailModal({
  selectedMedia,
  deletePreview,
  modalMode,
  setModalMode,
  editTitle,
  setEditTitle,
  editYear,
  setEditYear,
  editTmdbId,
  setEditTmdbId,
  editPosterUrl,
  setEditPosterUrl,
  editBackdropUrl,
  setEditBackdropUrl,
  editTrailerUrl,
  setEditTrailerUrl,
  saving,
  deleteSourceFiles,
  setDeleteSourceFiles,
  handleSaveEdit,
  handleRefreshFromTmdb,
  handleDelete,
  closeModal,
  detailsExtra
}: MediaDetailModalProps) {
  // Escape closes, except while saving; the focus stays inside (ADMIN-6D)
  const dialog = useAdminDialog<HTMLDivElement>({ onClose: closeModal, busy: saving })

  return (
    <div className={styles.overlay} onClick={closeModal}>
      <div
        ref={dialog.ref}
        className={styles.window}
        role="dialog"
        aria-modal="true"
        aria-labelledby="media-detail-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={dialog.onKeyDown}
      >
        <button type="button" className={styles.close} onClick={closeModal} aria-label="Fermer la fiche">
          <X size={18} aria-hidden="true" />
        </button>

        {/* Tabs */}
        <div className={styles.tabs} role="group" aria-label="Partie de la fiche">
          <button
            type="button"
            className={styles.tab}
            aria-pressed={modalMode === 'view'}
            onClick={() => setModalMode('view')}
          >
            Détails
          </button>
          <button
            type="button"
            className={styles.tab}
            aria-pressed={modalMode === 'edit'}
            onClick={() => setModalMode('edit')}
          >
            Modifier
          </button>
        </div>

        {modalMode === 'view' ? (
          <ViewMode
            selectedMedia={selectedMedia}
            deletePreview={deletePreview}
            deleteSourceFiles={deleteSourceFiles}
            setDeleteSourceFiles={setDeleteSourceFiles}
            handleDelete={handleDelete}
            closeModal={closeModal}
            extra={detailsExtra}
          />
        ) : (
          <EditMode
            selectedMedia={selectedMedia}
            editTitle={editTitle}
            setEditTitle={setEditTitle}
            editYear={editYear}
            setEditYear={setEditYear}
            editTmdbId={editTmdbId}
            setEditTmdbId={setEditTmdbId}
            editPosterUrl={editPosterUrl}
            setEditPosterUrl={setEditPosterUrl}
            editBackdropUrl={editBackdropUrl}
            setEditBackdropUrl={setEditBackdropUrl}
            editTrailerUrl={editTrailerUrl}
            setEditTrailerUrl={setEditTrailerUrl}
            saving={saving}
            setModalMode={setModalMode}
            handleSaveEdit={handleSaveEdit}
            handleRefreshFromTmdb={handleRefreshFromTmdb}
          />
        )}
      </div>
    </div>
  )
}

// ─── Vue Détails ─────────────────────────────────────────────────────────────

interface ViewModeProps {
  selectedMedia: MediaItem
  deletePreview: DeletePreviewReading | null
  deleteSourceFiles: boolean
  setDeleteSourceFiles: (value: boolean) => void
  handleDelete: () => void
  closeModal: () => void
  extra?: ReactNode
}

function ViewMode({
  selectedMedia,
  deletePreview,
  deleteSourceFiles,
  setDeleteSourceFiles,
  handleDelete,
  closeModal,
  extra
}: ViewModeProps) {
  const isSeries = selectedMedia.type === 'series'

  return (
    <>
      <h3 id="media-detail-title" className={styles.title}>
        {isSeries
          ? <Tv size={20} className={styles.titleIcon} aria-hidden="true" />
          : <Film size={20} className={styles.titleIcon} aria-hidden="true" />}
        {selectedMedia.title}
      </h3>

      <div className={styles.summary}>
        <div className={styles.poster}>
          {selectedMedia.poster_url && !selectedMedia.poster_url.includes('placeholder') ? (
            <TmdbImage src={selectedMedia.poster_url} kind="poster" sizes={IMAGE_SIZES.adminDetailPoster} alt={selectedMedia.title} width={100} height={150} className={styles.posterImage} />
          ) : (
            <div className={styles.posterEmpty}>
              {isSeries ? <Tv size={28} aria-hidden="true" /> : <Film size={28} aria-hidden="true" />}
            </div>
          )}
        </div>

        <dl className={styles.facts}>
          <dt>Type</dt>
          <dd>{isSeries ? 'Série TV' : 'Film'}</dd>
          {selectedMedia.year && (
            <>
              <dt>Année</dt>
              <dd>{selectedMedia.year}</dd>
            </>
          )}
          {selectedMedia.tmdb_id && (
            <>
              <dt>TMDB ID</dt>
              <dd>{selectedMedia.tmdb_id}</dd>
            </>
          )}
          {selectedMedia.trailer_url && (
            <>
              <dt>Bande-annonce</dt>
              <dd>
                <a href={selectedMedia.trailer_url} target="_blank" rel="noopener noreferrer" className={styles.link}>
                  {selectedMedia.trailer_url}
                </a>
              </dd>
            </>
          )}
          {isSeries && deletePreview?.episodes !== undefined && (
            <>
              <dt>Épisodes</dt>
              <dd>{deletePreview.episodes}</dd>
            </>
          )}
        </dl>
      </div>

      {extra}

      {/* Zone de suppression */}
      {deletePreview && (
        <section className={styles.deletion} aria-labelledby="media-detail-deletion">
          <h4 id="media-detail-deletion" className={styles.deletionTitle}>Suppression</h4>
          <ul className={styles.deletionList}>
            <li>{isSeries ? `La série et ses ${countLabel(deletePreview.episodes || 0, 'épisode', 'épisodes')}` : 'Le film'}</li>
            {deletePreview.favorites > 0 && <li>{countLabel(deletePreview.favorites, 'favori', 'favoris')}</li>}
            {deletePreview.playbackPositions > 0 && (
              <li>{countLabel(deletePreview.playbackPositions, 'position de lecture', 'positions de lecture')}</li>
            )}
            {deletePreview.hasTranscoded && <li>Fichiers transcodés</li>}
          </ul>

          {deletePreview.hasSourceFiles && (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={deleteSourceFiles}
                onChange={(e) => setDeleteSourceFiles(e.target.checked)}
              />
              {sourceFilesLabel(deletePreview)}
            </label>
          )}
        </section>
      )}

      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={closeModal}>Fermer</button>
        <button type="button" className={styles.button} onClick={handleDelete}>Supprimer</button>
      </div>
    </>
  )
}

// ─── Mode Édition ────────────────────────────────────────────────────────────

interface EditModeProps {
  selectedMedia: MediaItem
  editTitle: string
  setEditTitle: (value: string) => void
  editYear: string
  setEditYear: (value: string) => void
  editTmdbId: string
  setEditTmdbId: (value: string) => void
  editPosterUrl: string
  setEditPosterUrl: (value: string) => void
  editBackdropUrl: string
  setEditBackdropUrl: (value: string) => void
  editTrailerUrl: string
  setEditTrailerUrl: (value: string) => void
  saving: boolean
  setModalMode: (mode: ModalMode) => void
  handleSaveEdit: () => Promise<void>
  handleRefreshFromTmdb: () => Promise<void>
}

function EditMode({
  selectedMedia,
  editTitle,
  setEditTitle,
  editYear,
  setEditYear,
  editTmdbId,
  setEditTmdbId,
  editPosterUrl,
  setEditPosterUrl,
  editBackdropUrl,
  setEditBackdropUrl,
  editTrailerUrl,
  setEditTrailerUrl,
  saving,
  setModalMode,
  handleSaveEdit,
  handleRefreshFromTmdb
}: EditModeProps) {
  const [showBackdropPicker, setShowBackdropPicker] = useState(false)

  return (
    <>
      <h3 id="media-detail-title" className={styles.editTitle}>Modifier les métadonnées</h3>

      <div className={styles.form}>
        <div className={styles.field}>
          <label htmlFor="media-edit-title" className={styles.label}>Titre</label>
          <input
            id="media-edit-title"
            type="text"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            className={styles.input}
            placeholder="Titre du média"
          />
        </div>

        <div className={styles.pair}>
          <div className={styles.field}>
            <label htmlFor="media-edit-year" className={styles.label}>Année</label>
            <input
              id="media-edit-year"
              type="number"
              value={editYear}
              onChange={(e) => setEditYear(e.target.value)}
              className={styles.input}
              placeholder="2024"
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="media-edit-tmdb" className={styles.label}>TMDB ID</label>
            <div className={styles.inline}>
              <input
                id="media-edit-tmdb"
                type="number"
                value={editTmdbId}
                onChange={(e) => setEditTmdbId(e.target.value)}
                className={styles.input}
                placeholder="12345"
              />
              <button
                type="button"
                onClick={handleRefreshFromTmdb}
                disabled={!editTmdbId || saving}
                className={`${styles.button} ${styles.iconButton}`}
                title="Importer depuis TMDB"
                aria-label="Importer depuis TMDB"
              >
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <div className={styles.field}>
          <label htmlFor="media-edit-poster" className={styles.label}>URL de l&apos;affiche</label>
          <input
            id="media-edit-poster"
            type="url"
            value={editPosterUrl}
            onChange={(e) => setEditPosterUrl(e.target.value)}
            className={styles.input}
            placeholder="https://image.tmdb.org/..."
          />
        </div>

        {editPosterUrl && (
          <div className={styles.preview}>
            <TmdbImage src={editPosterUrl} kind="poster" sizes={IMAGE_SIZES.adminDetailPoster} alt="Aperçu" width={100} height={150} className={styles.posterImage} />
          </div>
        )}

        {/* Backdrop */}
        <div className={styles.field}>
          <span className={styles.label}>Image de fond</span>
          {editBackdropUrl ? (
            <div className={styles.backdrop}>
              <TmdbImage
                src={editBackdropUrl}
                kind="backdrop"
                sizes={IMAGE_SIZES.adminBackdropPreview}
                alt="Image de fond actuelle"
                width={480}
                height={270}
                className={styles.backdropImage}
              />
              {editTmdbId && (
                <div className={styles.backdropBar}>
                  <button type="button" onClick={() => setShowBackdropPicker(true)} className={styles.button}>
                    <ImageIcon size={14} aria-hidden="true" />
                    Changer
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className={styles.backdropEmpty}>
              <ImageIcon size={22} aria-hidden="true" />
              <p>Aucune image de fond</p>
              {editTmdbId && (
                <button type="button" onClick={() => setShowBackdropPicker(true)} className={styles.button}>
                  Choisir sur TMDB
                </button>
              )}
            </div>
          )}
        </div>

        <div className={styles.field}>
          <label htmlFor="media-edit-trailer" className={styles.label}>Bande-annonce YouTube</label>
          <input
            id="media-edit-trailer"
            type="url"
            value={editTrailerUrl}
            onChange={(e) => setEditTrailerUrl(e.target.value)}
            className={styles.input}
            placeholder="https://www.youtube.com/watch?v=..."
            aria-describedby="media-edit-trailer-help"
          />
          <p id="media-edit-trailer-help" className={styles.help}>
            Vide = bande-annonce automatique depuis TMDB
          </p>
        </div>
      </div>

      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={() => setModalMode('view')}>Annuler</button>
        <button type="button" className={`${styles.button} ${styles.buttonFilled}`} onClick={handleSaveEdit} disabled={saving}>
          {saving ? <><RefreshCw size={16} className={styles.spin} aria-hidden="true" /> Enregistrement...</> : 'Enregistrer'}
        </button>
      </div>

      {/* Modal sélection backdrop */}
      {showBackdropPicker && editTmdbId && (
        <BackdropEditModal
          tmdbId={parseInt(editTmdbId, 10)}
          type={selectedMedia.type}
          title={editTitle || selectedMedia.title}
          currentBackdropUrl={editBackdropUrl}
          onSelect={(url) => {
            setEditBackdropUrl(url)
            setShowBackdropPicker(false)
          }}
          onClose={() => setShowBackdropPicker(false)}
        />
      )}
    </>
  )
}
