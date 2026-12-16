/**
 * Page Séries - Catalogue complet des séries TV
 * Même layout que la page Films avec rangées scrollables
 *
 * /series?fiche=<id> opens that series' sheet over the catalogue once it has
 * loaded (links of LEON's emails, COURRIELS-2a); closing the sheet takes the
 * parameter out of the address.
 *
 * A load that fails is not taken for an empty catalogue: a message with
 * « Réessayer », reported as a page incident (ALERTES-2).
 */

'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import Link from 'next/link'
import Header from '@/components/Header/Header'
import HeroSection from '@/components/HeroSection/HeroSection'
import MovieRow from '@/components/MovieRow/MovieRow'
import SeriesModal from '@/components/SeriesModal/SeriesModal'
import ContinueWatchingRow, { type MediaWithProgress } from '@/components/ContinueWatchingRow/ContinueWatchingRow'
import SearchResultsGrid from '@/components/SearchResultsGrid/SearchResultsGrid'
import { normalizeString, similarity } from '@/components/SmartSearch/searchUtils'
import { extractYoutubeId } from '@/lib/youtube'
import styles from './series.module.css'
import { sessionFetch } from '@/lib/session-client'
import { useLinkedSheet } from '@/lib/hooks/useLinkedSheet'
import SheetNotice from '@/components/SheetNotice/SheetNotice'
import { compareLatestAvailableFirst } from '@/lib/availability'
import { describeLoadFailure, type LoadFailure } from '@/lib/incidents/page'
import { useShownFailureReport } from '@/lib/hooks/useShownFailureReport'

interface SeriesData {
  id: string
  title: string
  poster_url: string | null
  backdrop_url: string | null
  rating: number
  first_air_date: string
  genres: string[]
  overview: string
  episodeCount?: number
  created_at?: string
  /** When its latest watchable episode became watchable (DISPONIBLE-1); absent until the migration */
  latest_available_at?: string | null
  tmdb_id?: number | null
  trailer_url?: string | null
}

const seriesId = (serie: SeriesData): string => serie.id

const SERIES_ROUTE = '/api/series/list'
const SERIES_LOAD_ERROR = 'Les séries n’ont pas pu être chargées.'

/** A series as the « latest available » order reads it: its latest episode, else its arrival */
const seriesAvailability = (serie: SeriesData) => ({
  available_at: serie.latest_available_at,
  created_at: serie.created_at,
})

export default function SeriesPage() {
  const [series, setSeries] = useState<SeriesData[]>([])
  const [loading, setLoading] = useState(true)
  // Why the last load failed; null when it did not
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null)
  const [selectedSeries, setSelectedSeries] = useState<SeriesData | null>(null)
  // Episode to resume directly when the series was opened from "Continuer le visionnage"
  const [resumeEpisode, setResumeEpisode] = useState<MediaWithProgress | null>(null)
  const [heroSeries, setHeroSeries] = useState<SeriesData | null>(null)
  const [heroTrailerKey, setHeroTrailerKey] = useState<string | null>(null) // 🎬 Trailer YouTube
  const [refreshKey, setRefreshKey] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [filteredSeries, setFilteredSeries] = useState<SeriesData[]>([])

  // The sheet named by the address (/series?fiche=<id>), once the series are there
  const openLinkedSeries = useCallback((serie: SeriesData) => {
    setResumeEpisode(null)
    setSelectedSeries(serie)
  }, [])
  const linkedSheet = useLinkedSheet({
    sheetKind: 'series',
    ready: !loading && series.length > 0,
    items: series,
    idOf: seriesId,
    open: openLinkedSeries,
  })
  
  const loadSeries = useCallback(async (silent = false) => {
    let status: number | null = null
    try {
      if (!silent) setLoading(true)
      
      const response = await sessionFetch(SERIES_ROUTE)
      status = response.status
      const result = await response.json()
      
      if (!response.ok || !result.success) {
        throw new Error('Erreur chargement séries')
      }
      
      const seriesList: SeriesData[] = result.series || []
      if (!silent) console.log(`✅ ${seriesList.length} séries chargées`)
      
      setSeries(seriesList)
      setLoadFailure(null)
      
      if (!silent) {
        const withBackdrop = seriesList.filter(s => s.backdrop_url)
        if (withBackdrop.length > 0) {
          const randomIndex = Math.floor(Math.random() * withBackdrop.length)
          setHeroSeries(withBackdrop[randomIndex])
        }
      }
    } catch (error) {
      if (!silent) console.error('❌ Erreur chargement séries:', error)
      setLoadFailure(describeLoadFailure(SERIES_ROUTE, status, error))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadSeries()
  }, [loadSeries])

  // Nothing to show because the load failed (series already shown stay)
  const showLoadError = !loading && series.length === 0 && loadFailure !== null
  useShownFailureReport({
    shown: showLoadError,
    message: SERIES_LOAD_ERROR,
    failure: loadFailure,
    kind: 'page',
    context: 'Séries',
  })

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadSeries(true)
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [loadSeries])

  useEffect(() => {
    async function loadTrailer() {
      if (!heroSeries) {
        setHeroTrailerKey(null)
        return
      }

      if (heroSeries.trailer_url) {
        const key = extractYoutubeId(heroSeries.trailer_url)
        if (key) {
          setHeroTrailerKey(key)
          return
        }
      }

      // Fallback: TMDB
      if (!heroSeries.tmdb_id) {
        setHeroTrailerKey(null)
        return
      }

      try {
        const response = await sessionFetch(`/api/trailer?tmdb_id=${heroSeries.tmdb_id}&type=tv`)
        const result = await response.json()
        
        if (result.success && result.trailer?.key) {
          setHeroTrailerKey(result.trailer.key)
        } else {
          setHeroTrailerKey(null)
        }
      } catch (error) {
        console.error('[HERO] Erreur chargement trailer:', error)
        setHeroTrailerKey(null)
      }
    }
    
    loadTrailer()
  }, [heroSeries])
  
  // Fonction de mélange aléatoire
  function shuffleArray<T>(array: T[]): T[] {
    const shuffled = [...array]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    return shuffled
  }

  // Recherche intelligente (Titre, Genre)
  function handleSearch(query: string) {
    setSearchQuery(query)
    
    if (!query || query.length < 2) {
      setFilteredSeries([])
      return
    }

    const normalizedQuery = normalizeString(query)
    const queryWords = normalizedQuery.split(/\s+/)

    const scoredResults = series.map(serie => {
      let score = 0

      // 1. Titre (Priorité absolue)
      const normalizedTitle = normalizeString(serie.title)
      const titleSimilarity = similarity(normalizedQuery, normalizedTitle)
      if (titleSimilarity > 0.6) score += titleSimilarity * 20
      if (normalizedTitle.includes(normalizedQuery)) score += 15

      // 2. Mots clés dans le titre
      queryWords.forEach(word => {
        if (word.length >= 3 && normalizedTitle.includes(word)) score += 5
      })

      // 3. Genre
      if (serie.genres && Array.isArray(serie.genres)) {
        serie.genres.forEach((genre: string) => {
          const normalizedGenre = normalizeString(genre)
          if (normalizedGenre.includes(normalizedQuery)) score += 5
        })
      }

      // 4. Année
      if (serie.first_air_date) {
        const year = new Date(serie.first_air_date).getFullYear().toString()
        if (year === normalizedQuery) score += 10
      }

      return { serie, score }
    })

    const filtered = scoredResults
      .filter(r => r.score > 1)
      .sort((a, b) => b.score - a.score)
      .map(r => r.serie)

    setFilteredSeries(filtered)
  }
  
  // Series of an in-progress episode; minimal object when the catalogue does not hold it yet
  // (the modal loads the full details from the id)
  const findSeriesForEpisode = (episode: MediaWithProgress): SeriesData | null => {
    if (!episode.series_id) return null
    const serie = series.find(s => String(s.id) === String(episode.series_id))
    return serie ?? {
      id: episode.series_id,
      title: episode.title || 'Série',
      poster_url: episode.poster_url || null,
      backdrop_url: episode.backdrop_url || null,
      rating: 0,
      first_air_date: '',
      genres: [],
      overview: ''
    }
  }

  const validSeries = useMemo(() => series.filter(s => s.title), [series])
  
  // « Récemment ajoutées »: the series whose latest episode became watchable last
  // first (DISPONIBLE-1), by the series' arrival while that time is unknown
  const recentSeries = useMemo(() => 
    [...validSeries]
      .sort((a, b) => compareLatestAvailableFirst(seriesAvailability(a), seriesAvailability(b)))
      .slice(0, 30),
    [validSeries]
  )
  
  // Séries les mieux notées (mélangées une seule fois)
  const topRated = useMemo(() => {
    const sorted = [...validSeries]
      .filter(s => s.rating && s.rating >= 7)
      .sort((a, b) => (b.rating || 0) - (a.rating || 0))
      .slice(0, 40)
    return shuffleArray(sorted).slice(0, 30)
  }, [validSeries])
  
  // Grouper par genres (mémorisé)
  const genreGroups = useMemo(() => {
    const groups: Record<string, SeriesData[]> = {}
    validSeries.forEach(serie => {
      if (serie.genres && Array.isArray(serie.genres)) {
        serie.genres.forEach(genre => {
          if (!groups[genre]) {
            groups[genre] = []
          }
          groups[genre].push(serie)
        })
      }
    })
    return groups
  }, [validSeries])
  
  // Mélanger et sélectionner les top genres (mémorisé)
  const topGenres = useMemo(() => 
    Object.entries(genreGroups)
      .filter(([_, seriesList]) => seriesList.length >= 3)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 10)
      .map(([genre, seriesList]) => ({
        genre,
        series: shuffleArray(seriesList).slice(0, 30)
      })),
    [genreGroups]
  )

  // Transformations mémorisées pour les props des composants enfants
  const searchResultsMovies = useMemo(() => 
    filteredSeries.map(s => ({
      ...s,
      tmdb_id: s.tmdb_id || 0,
      original_title: s.title,
      release_date: s.first_air_date,
      pcloud_fileid: null,
      created_at: s.created_at || '',
      year: s.first_air_date ? new Date(s.first_air_date).getFullYear() : undefined
    })),
    [filteredSeries]
  )

  const recentSeriesMovies = useMemo(() =>
    recentSeries.map(s => ({
      ...s,
      tmdb_id: 0,
      original_title: s.title,
      release_date: s.first_air_date,
      pcloud_fileid: null,
      created_at: '',
      year: s.first_air_date ? new Date(s.first_air_date).getFullYear() : undefined
    })),
    [recentSeries]
  )

  const topRatedMovies = useMemo(() =>
    topRated.map(s => ({
      ...s,
      tmdb_id: 0,
      original_title: s.title,
      release_date: s.first_air_date,
      pcloud_fileid: null,
      created_at: '',
      year: s.first_air_date ? new Date(s.first_air_date).getFullYear() : undefined
    })),
    [topRated]
  )

  const allSeriesMovies = useMemo(() =>
    validSeries.map(s => ({
      ...s,
      tmdb_id: 0,
      original_title: s.title,
      release_date: s.first_air_date,
      pcloud_fileid: null,
      created_at: '',
      year: s.first_air_date ? new Date(s.first_air_date).getFullYear() : undefined
    })),
    [validSeries]
  )

  // Mémoriser les transformations par genre
  const genreMoviesMap = useMemo(() => {
    const map = new Map<string, any[]>()
    topGenres.forEach(({ genre, series: genreSeries }) => {
      map.set(genre, genreSeries.map(s => ({
        ...s,
        tmdb_id: 0,
        original_title: s.title,
        release_date: s.first_air_date,
        pcloud_fileid: null,
        created_at: '',
        year: s.first_air_date ? new Date(s.first_air_date).getFullYear() : undefined
      })))
    })
    return map
  }, [topGenres])
  
  if (loading) {
    return (
      <div className={styles.loading}>
        <div className={styles.spinner}></div>
        <p>Chargement des séries...</p>
      </div>
    )
  }
  
  if (showLoadError) {
    return (
      <>
        <Header />
        <div className={styles.empty} role="alert">
          <h1>{SERIES_LOAD_ERROR}</h1>
          <p>Réessayez dans un instant.</p>
          <button type="button" className={styles.retry} onClick={() => loadSeries()}>
            Réessayer
          </button>
        </div>
      </>
    )
  }

  if (validSeries.length === 0) {
    return (
      <>
        <Header />
        <div className={styles.empty}>
          <h1>Aucune série disponible</h1>
          <p>Scannez vos séries pour les voir apparaître ici</p>
          {/* A client-side move: a full load would stop the uploads under way (TÉLÉVERSEMENT-4) */}
          <Link href="/admin" className={styles.adminLink}>
            Aller à l&apos;admin
          </Link>
        </div>
      </>
    )
  }
  
  return (
    <>
      <Header 
        series={validSeries as any} 
        onSeriesClick={setSelectedSeries as any}
        onSearch={handleSearch}
      />
      
      <main className={styles.main}>
        {searchQuery.length >= 2 ? (
          <SearchResultsGrid 
            movies={searchResultsMovies as any}
            query={searchQuery}
            onMovieClick={(movie) => {
              const serie = series.find(s => s.id === movie.id)
              if (serie) setSelectedSeries(serie)
            }}
          />
        ) : (
          <>
        {heroSeries && (
          <HeroSection 
            movie={{
              ...heroSeries,
              tmdb_id: heroSeries.tmdb_id || 0,
              original_title: heroSeries.title,
              release_date: heroSeries.first_air_date,
              pcloud_fileid: null,
              created_at: '',
              year: heroSeries.first_air_date ? new Date(heroSeries.first_air_date).getFullYear() : undefined,
              trailerKey: heroTrailerKey // 🎬 Passer le trailer
            } as any}
            onInfoClick={() => setSelectedSeries(heroSeries)}
            showPlayButton={false}
          />
        )}
        
        <div className={styles.content}>
          {/* Carrousel: Continuer le visionnage (EPISODES uniquement) */}
          <ContinueWatchingRow
            onMovieClick={() => {}}
            onEpisodePlay={(episode) => {
              // Poster click: resume this episode directly in the player
              const serie = findSeriesForEpisode(episode)
              if (serie) {
                setResumeEpisode(episode)
                setSelectedSeries(serie)
              }
            }}
            onEpisodeInfo={(episode) => {
              // "i" button: open the series details sheet
              const serie = findSeriesForEpisode(episode)
              if (serie) {
                setResumeEpisode(null)
                setSelectedSeries(serie)
              }
            }}
            onRefresh={() => setRefreshKey(k => k + 1)}
            refreshKey={refreshKey}
            filter="episodes"
          />

          <div className={styles.rows}>
            {recentSeries.length > 0 && (
              <>
                <MovieRow
                  title="Récemment ajoutées"
                  movies={recentSeriesMovies as any}
                  onMovieClick={(movie) => {
                    const serie = series.find(s => s.id === movie.id)
                    if (serie) setSelectedSeries(serie)
                  }}
                />
                <div className={styles.separator}></div>
              </>
            )}
            
            {topRated.length > 0 && (
              <>
                <MovieRow
                  title="Mieux notées"
                  movies={topRatedMovies as any}
                  onMovieClick={(movie) => {
                    const serie = series.find(s => s.id === movie.id)
                    if (serie) setSelectedSeries(serie)
                  }}
                />
                <div className={styles.separator}></div>
              </>
            )}
            
            {topGenres.map(({ genre }) => {
              const genreMovies = genreMoviesMap.get(genre)
              if (!genreMovies) return null
              
              return (
                <div key={genre}>
                  <MovieRow
                    title={genre}
                    movies={genreMovies as any}
                    onMovieClick={(movie) => {
                      const serie = series.find(s => s.id === movie.id)
                      if (serie) setSelectedSeries(serie)
                    }}
                  />
                  <div className={styles.separator}></div>
                </div>
              )
            })}
            
            {/* Toutes les séries */}
            {validSeries.length > 0 && (
              <MovieRow
                title="Toutes les séries"
                movies={allSeriesMovies as any}
                onMovieClick={(movie) => {
                  const serie = series.find(s => s.id === movie.id)
                  if (serie) setSelectedSeries(serie)
                }}
              />
            )}
          </div>
        </div>
          </>
        )}
        
        {selectedSeries && (
          <SeriesModal
            series={selectedSeries}
            autoPlayEpisodeId={resumeEpisode?.id}
            autoPlayEpisode={resumeEpisode ?? undefined}
            onClose={() => {
              setSelectedSeries(null)
              linkedSheet.clearSheetParam()
              setResumeEpisode(null)
              setRefreshKey(k => k + 1) // Rafraîchir le carrousel
            }}
          />
        )}
        <SheetNotice visible={linkedSheet.unavailable} onDismiss={linkedSheet.dismissNotice} />
      </main>
    </>
  )
}
