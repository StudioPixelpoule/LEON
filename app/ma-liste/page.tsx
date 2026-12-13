/**
 * Page Ma liste - the user's favourite films and series, and the films in
 * progress. Same poster cards as the rows (PosterCard, FRONT-3), in a grid
 * with the page margin of Films and Séries (FRONT-6). « Favoris » mixes films
 * and series, most recently added first; a series card reads like one of the
 * Séries page and opens the series sheet. « En cours » holds films only, from
 * the shared hook useContinueWatching.
 */

'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { X } from 'lucide-react'
import Header from '@/components/Header/Header'
import PosterCard from '@/components/PosterCard/PosterCard'
import MovieModal from '@/components/MovieModal/MovieModalWithTV'
import SeriesModal from '@/components/SeriesModal/SeriesModal'
import { useAuth } from '@/contexts/AuthContext'
import { useContinueWatching } from '@/lib/hooks/useContinueWatching'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import type { GroupedMedia } from '@/app/api/media/grouped/route'
import type { FavoriteItem, FavoriteSeriesItem, FavoriteType } from '@/lib/favorites'
import styles from './ma-liste.module.css'
import { sessionFetch } from '@/lib/session-client'

type Tab = 'favorites' | 'in-progress'

/** A card of the page: a film (both tabs) or a series (« Favoris » only) */
type ListItem = GroupedMedia & { media_type?: FavoriteType | string | null }

/** Films and series share no id, but a key per kind keeps React safe */
const keyOf = (item: ListItem): string => `${item.media_type === 'series' ? 'series' : 'movie'}-${item.id}`

/** Progress of a film in progress, when the list item carries it */
function progressOf(movie: GroupedMedia): number | null {
  const percent = (movie as { progress_percent?: number }).progress_percent
  return typeof percent === 'number' && percent > 0 ? percent : null
}

export default function MaListePage() {
  const { user } = useAuth()
  const [favorites, setFavorites] = useState<ListItem[]>([])
  const [favLoading, setFavLoading] = useState(true)
  const [selectedMovie, setSelectedMovie] = useState<GroupedMedia | null>(null)
  const [selectedSeries, setSelectedSeries] = useState<FavoriteSeriesItem | null>(null)
  const [activeTab, setActiveTab] = useState<Tab>('favorites')

  // Hook partagé pour les médias en cours
  const {
    media: inProgress,
    loading: progressLoading,
    refresh: refreshProgress,
    remove: removeProgress
  } = useContinueWatching({ userId: user?.id })

  // Charger les favoris
  useEffect(() => {
    if (user?.id) {
      loadFavorites()
      refreshProgress()
    }
  }, [user?.id, refreshProgress])

  async function loadFavorites() {
    if (!user?.id) return
    setFavLoading(true)
    try {
      const favResponse = await sessionFetch('/api/favorites?type=all')
      if (favResponse.ok) {
        const favData = (await favResponse.json()) as { favorites?: FavoriteItem[] }
        setFavorites((favData.favorites || []) as unknown as ListItem[])
      }
    } catch (error) {
      console.error('[API] Erreur chargement favoris:', error)
    } finally {
      setFavLoading(false)
    }
  }

  async function handleRemoveFavorite(item: ListItem) {
    const mediaType: FavoriteType = item.media_type === 'series' ? 'series' : 'movie'
    // Optimistic update
    setFavorites(prev => prev.filter(m => keyOf(m) !== keyOf(item)))

    try {
      await sessionFetch(`/api/favorites?mediaId=${encodeURIComponent(item.id)}&mediaType=${mediaType}`, {
        method: 'DELETE'
      })
    } catch (error) {
      console.error('[API] Erreur suppression favori:', error)
      loadFavorites()
    }
  }

  const loading = activeTab === 'favorites' ? favLoading : progressLoading
  const currentList: ListItem[] = activeTab === 'favorites' ? favorites : inProgress
  const emptyMessage = activeTab === 'favorites'
    ? 'Aucun film ni aucune série dans votre liste. Ajoutez-en depuis la fiche d’un film ou d’une série, avec « Ma liste ».'
    : 'Aucun film en cours.'

  /** A series opens its sheet, a film the film sheet */
  function openItem(item: ListItem) {
    if (activeTab === 'favorites' && item.media_type === 'series') {
      setSelectedSeries(item as unknown as FavoriteSeriesItem)
    } else {
      setSelectedMovie(item)
    }
  }

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'favorites', label: 'Favoris', count: favorites.length },
    { id: 'in-progress', label: 'En cours', count: inProgress.length },
  ]

  return (
    <>
      <Header />
      <main className={styles.main}>
        <h1 className={styles.title}>Ma liste</h1>

        <div className={styles.tabs} role="group" aria-label="Contenu de la liste">
          {tabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              className={styles.tab}
              onClick={() => setActiveTab(tab.id)}
              aria-pressed={activeTab === tab.id}
            >
              {tab.label}
              {tab.count > 0 && <span className={styles.count}>{tab.count}</span>}
            </button>
          ))}
        </div>

        {loading ? (
          <div className={styles.loading} role="status" aria-label="Chargement de votre liste">
            <span className={styles.spinner} aria-hidden="true" />
          </div>
        ) : currentList.length === 0 ? (
          <div className={styles.empty}>
            <p className={styles.emptyText}>{emptyMessage}</p>
            <Link href="/films" className={styles.emptyPill}>
              Voir les films
            </Link>
          </div>
        ) : (
          <ul className={styles.grid}>
            {currentList.map((movie) => {
              const progress = activeTab === 'in-progress' ? progressOf(movie) : null
              return (
                <li key={keyOf(movie)} className={styles.cell}>
                  <PosterCard
                    item={movie}
                    onSelect={openItem}
                    sizes={IMAGE_SIZES.myListPoster}
                    layout="grid"
                  />

                  {/* Over the poster, as on the « Continuer le visionnage » cards */}
                  {progress !== null && (
                    <div className={styles.progressBar} aria-hidden="true">
                      <div className={styles.progressFill} style={{ width: `${progress}%` }} />
                    </div>
                  )}
                  <button
                    type="button"
                    className={styles.removeBtn}
                    onClick={() => activeTab === 'favorites'
                      ? handleRemoveFavorite(movie)
                      : removeProgress(movie.id)
                    }
                    title="Retirer de la liste"
                    aria-label={`Retirer ${movie.title} de la liste`}
                  >
                    <X size={18} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {selectedMovie && (
          <MovieModal
            movie={selectedMovie}
            onClose={() => {
              setSelectedMovie(null)
              loadFavorites()
              refreshProgress(true)
            }}
            onPlayClick={() => {}}
          />
        )}

        {selectedSeries && (
          <SeriesModal
            series={selectedSeries}
            onClose={() => {
              setSelectedSeries(null)
              loadFavorites()
            }}
          />
        )}
      </main>
    </>
  )
}
