'use client'

import { useEffect, useState } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import {
  Film,
  Search,
  RefreshCw,
  Upload,
  FileVideo
} from 'lucide-react'
import styles from './ImportSection.module.css'
import { sessionFetch } from '@/lib/session-client'
import { nasOnlyMessage } from '@/lib/nas-only'

// ─── Types ───────────────────────────────────────────────────────────────────

interface TMDBResult {
  id: number
  title: string
  year: number | null
  poster_url: string | null
  overview: string
  vote_average: number
}

interface UnimportedFile {
  filename: string
  filepath: string
  cleanName: string
  year: number | null
}

interface ImportResult {
  success: boolean
  message?: string
  error?: string
  film?: { title?: string }
}

// ─── Composant ───────────────────────────────────────────────────────────────

/** Shown, in place of a browser dialog, while TMDB matches wait for a path */
export const PATH_FIRST_MESSAGE = 'Entrez d\'abord le chemin du fichier pour associer un film.'

const ratingFormat = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

interface ImportSectionProps {
  /** Opens the form at once (the Médiathèque screen shows it in its own panel) */
  defaultOpen?: boolean
  /** Called after a film was imported */
  onImported?: () => void
  /** Told when an import starts and ends (the panel does not close on Escape meanwhile) */
  onBusyChange?: (busy: boolean) => void
}

/**
 * Section d'import manuel : import par chemin, recherche TMDB,
 * et liste des fichiers non importés.
 * Gère son propre état interne (auto-contenu).
 */
export function ImportSection({ defaultOpen = false, onImported, onBusyChange }: ImportSectionProps = {}) {
  const [showImport, setShowImport] = useState(defaultOpen)
  const [importPath, setImportPath] = useState('')
  const [importQuery, setImportQuery] = useState('')
  const [importing, setImporting] = useState(false)
  const [searchingTMDB, setSearchingTMDB] = useState(false)
  const [tmdbResults, setTmdbResults] = useState<TMDBResult[]>([])
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const [unimportedFiles, setUnimportedFiles] = useState<UnimportedFile[]>([])
  const [loadingUnimported, setLoadingUnimported] = useState(false)

  async function loadUnimportedFiles() {
    setLoadingUnimported(true)
    try {
      const response = await sessionFetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'list-unimported' }),
        credentials: 'include'
      })
      const data = await response.json()
      // Outside the NAS the list is refused: said at once, where an import's error would be
      const offNas = nasOnlyMessage(data)
      if (offNas) setImportResult({ success: false, error: offNas })
      if (data.files) {
        setUnimportedFiles(data.files)
      }
    } catch (error) {
      console.error('[IMPORT] Erreur chargement fichiers:', error)
    } finally {
      setLoadingUnimported(false)
    }
  }

  async function searchTMDB(query: string) {
    if (!query.trim()) return
    setSearchingTMDB(true)
    setTmdbResults([])
    try {
      const response = await sessionFetch(`/api/import?query=${encodeURIComponent(query)}`, { credentials: 'include' })
      const data = await response.json()
      if (data.results) {
        setTmdbResults(data.results)
      }
    } catch (error) {
      console.error('[IMPORT] Erreur recherche TMDB:', error)
    } finally {
      setSearchingTMDB(false)
    }
  }

  /** Imports the given file: the path field, or the line clicked under "Fichiers non importés" */
  async function handleImportByPath(filepath: string) {
    if (!filepath.trim() || importing) return
    setImporting(true)
    setImportResult(null)
    try {
      const response = await sessionFetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'filepath', filepath }),
        credentials: 'include'
      })
      const data = await response.json()
      setImportResult(data)
      if (data.success) {
        setImportPath('')
        loadUnimportedFiles()
        onImported?.()
      }
    } catch {
      setImportResult({ success: false, error: 'Erreur lors de l\'import' })
    } finally {
      setImporting(false)
    }
  }

  async function handleImportWithTMDB(filepath: string, tmdbId: number) {
    setImporting(true)
    setImportResult(null)
    try {
      const response = await sessionFetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'tmdb', filepath, tmdbId }),
        credentials: 'include'
      })
      const data = await response.json()
      setImportResult(data)
      if (data.success) {
        setTmdbResults([])
        setImportQuery('')
        setImportPath('')
        loadUnimportedFiles()
        onImported?.()
      }
    } catch {
      setImportResult({ success: false, error: 'Erreur lors de l\'import' })
    } finally {
      setImporting(false)
    }
  }

  useEffect(() => {
    onBusyChange?.(importing)
  }, [importing, onBusyChange])

  // Opened from the start: the files not imported yet are listed at once
  useEffect(() => {
    if (defaultOpen) void loadUnimportedFiles()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pathMissing = !importPath.trim()

  const form = (
    <div className={styles.body}>
      {/* Message résultat */}
      {importResult && (
        <div className={styles.result} role={importResult.success ? 'status' : 'alert'}>
          <span className={`${styles.pixel} ${importResult.success ? '' : styles.pixelSignal}`} aria-hidden="true" />
          <span>
            {importResult.success
              ? `${importResult.film?.title} importé avec succès.`
              : importResult.error
            }
          </span>
        </div>
      )}

      {/* Import par chemin */}
      <div className={styles.field}>
        <label htmlFor="import-path" className={styles.label}>
          Chemin du fichier (relatif ou absolu)
        </label>
        <div className={styles.inline}>
          <input
            id="import-path"
            type="text"
            value={importPath}
            onChange={(e) => setImportPath(e.target.value)}
            placeholder="/leon/media/films/MonFilm.mkv"
            className={styles.input}
          />
          <button
            type="button"
            className={`${styles.button} ${styles.buttonFilled}`}
            onClick={() => void handleImportByPath(importPath)}
            disabled={importing || pathMissing}
          >
            {importing ? <RefreshCw size={16} className={styles.spin} aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}
            Importer
          </button>
        </div>
      </div>

      {/* Recherche TMDB pour association manuelle */}
      <div className={styles.field}>
        <label htmlFor="import-tmdb-query" className={styles.label}>
          Rechercher sur TMDB (pour forcer une correspondance)
        </label>
        <div className={styles.inline}>
          <input
            id="import-tmdb-query"
            type="text"
            value={importQuery}
            onChange={(e) => setImportQuery(e.target.value)}
            placeholder="Nom du film..."
            className={styles.input}
            onKeyDown={(e) => e.key === 'Enter' && searchTMDB(importQuery)}
          />
          <button
            type="button"
            className={styles.button}
            onClick={() => searchTMDB(importQuery)}
            disabled={searchingTMDB || !importQuery.trim()}
          >
            {searchingTMDB ? <RefreshCw size={16} className={styles.spin} aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
            Rechercher
          </button>
        </div>
      </div>

      {/* Résultats TMDB */}
      {tmdbResults.length > 0 && (
        <div className={styles.section}>
          <p className={styles.text}>Sélectionnez un film puis cliquez sur « Associer » :</p>
          {/* No path yet: said here, never in a browser dialog */}
          {pathMissing && (
            <p id="import-path-first" className={styles.notice} role="status">
              <span className={`${styles.pixel} ${styles.pixelSignal}`} aria-hidden="true" />
              <span>{PATH_FIRST_MESSAGE}</span>
            </p>
          )}
          <ul className={styles.list}>
            {tmdbResults.map((movie) => (
              <li key={movie.id} className={styles.item}>
                <span className={styles.thumb}>
                  {movie.poster_url ? (
                    <TmdbImage
                      src={movie.poster_url}
                      kind="poster"
                      sizes={IMAGE_SIZES.adminThumb40}
                      alt=""
                      width={40}
                      height={60}
                      className={styles.thumbImage}
                    />
                  ) : (
                    <span className={styles.thumbEmpty}>
                      <Film size={16} aria-hidden="true" />
                    </span>
                  )}
                </span>
                <span className={styles.itemText}>
                  <span className={styles.itemTitle}>{movie.title}</span>
                  <span className={styles.itemMeta}>
                    {movie.year || 'Date inconnue'}
                    {typeof movie.vote_average === 'number' && ` · note ${ratingFormat.format(movie.vote_average)}`}
                  </span>
                </span>
                <button
                  type="button"
                  className={`${styles.button} ${styles.buttonFilled}`}
                  onClick={() => {
                    if (!pathMissing) handleImportWithTMDB(importPath, movie.id)
                  }}
                  disabled={importing || pathMissing}
                  aria-describedby={pathMissing ? 'import-path-first' : undefined}
                >
                  Associer
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Fichiers non importés */}
      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <p className={styles.text}>
            Fichiers non importés ({unimportedFiles.length})
          </p>
          <button
            type="button"
            className={styles.button}
            onClick={loadUnimportedFiles}
            disabled={loadingUnimported}
          >
            <RefreshCw size={14} className={loadingUnimported ? styles.spin : undefined} aria-hidden="true" />
            Rafraîchir
          </button>
        </div>

        {unimportedFiles.length > 0 ? (
          <ul className={styles.list}>
            {unimportedFiles.map((file, idx) => (
              <li key={idx} className={styles.item}>
                <button
                  type="button"
                  className={styles.fileChoice}
                  onClick={() => setImportPath(file.filepath)}
                  title="Mettre ce chemin dans le champ"
                >
                  <FileVideo size={16} className={styles.fileIcon} aria-hidden="true" />
                  <span className={styles.itemText}>
                    <span className={styles.fileName}>
                      {file.cleanName}
                      {file.year && <span className={styles.fileYear}> ({file.year})</span>}
                    </span>
                    <span className={styles.filePath}>{file.filename}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.button}
                  onClick={(e) => {
                    e.stopPropagation()
                    // The file of this line, not what the path field held before the click
                    setImportPath(file.filepath)
                    void handleImportByPath(file.filepath)
                  }}
                  disabled={importing}
                >
                  Import auto
                </button>
              </li>
            ))}
          </ul>
        ) : loadingUnimported ? (
          <p className={styles.empty} role="status">Chargement...</p>
        ) : (
          <p className={styles.empty}>Tous les fichiers sont importés.</p>
        )}
      </div>
    </div>
  )

  // Opened from the start, the page's panel frames and names the form
  if (defaultOpen) return form

  return (
    <div className={styles.card}>
      <div className={styles.cardHead}>
        <h3 className={styles.cardTitle}>Import manuel</h3>
        <button
          type="button"
          className={styles.button}
          onClick={() => {
            setShowImport(!showImport)
            if (!showImport) loadUnimportedFiles()
          }}
        >
          {showImport ? 'Fermer' : 'Ouvrir'}
        </button>
      </div>
      {showImport && form}
    </div>
  )
}
