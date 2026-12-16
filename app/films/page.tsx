/**
 * Page Films - Catalogue complet des films
 *
 * /films?fiche=<id> opens that film's sheet over the catalogue once it has
 * loaded (links of LEON's emails, COURRIELS-2a); closing the sheet takes the
 * parameter out of the address.
 *
 * A load that fails is not taken for an empty catalogue: a message with
 * « Réessayer », reported as a page incident (ALERTES-2).
 */

'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import Header from '@/components/Header/Header'
import HeroSection from '@/components/HeroSection/HeroSection'
import MovieRow from '@/components/MovieRow/MovieRow'
import LazyMovieRow from '@/components/MovieRow/LazyMovieRow'
import MovieModal from '@/components/MovieModal/MovieModalWithTV'
import ContinueWatchingRow from '@/components/ContinueWatchingRow/ContinueWatchingRow'
import FavoritesRow from '@/components/FavoritesRow/FavoritesRow'
import RandomMoviesRow from '@/components/RandomMoviesRow/RandomMoviesRow'
import SearchResultsGrid from '@/components/SearchResultsGrid/SearchResultsGrid'
import type { GroupedMedia } from '@/app/api/media/grouped/route'
import { extractYoutubeId } from '@/lib/youtube'
import { groupMoviesByCategories, selectTopCategories } from '@/lib/genreClassification'
import { normalizeString, similarity } from '@/components/SmartSearch/searchUtils'
import styles from './films.module.css'
import { sessionFetch } from '@/lib/session-client'
import { useLinkedSheet } from '@/lib/hooks/useLinkedSheet'
import { sortLatestAvailableFirst } from '@/lib/availability'
import SheetNotice from '@/components/SheetNotice/SheetNotice'
import { describeLoadFailure, type LoadFailure } from '@/lib/incidents/page'
import { useShownFailureReport } from '@/lib/hooks/useShownFailureReport'

const movieId = (movie: GroupedMedia): string => movie.id

const MOVIES_ROUTE = '/api/media/grouped?type=movie'
const FILMS_LOAD_ERROR = 'Les films n’ont pas pu être chargés.'

export default function FilmsPage() {
  const [movies, setMovies] = useState<GroupedMedia[]>([])
  const [loading, setLoading] = useState(true)
  // Why the last load failed; null when it did not
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null)
  const [selectedMovie, setSelectedMovie] = useState<GroupedMedia | null>(null)
  const [autoPlay, setAutoPlay] = useState(false) // Pour lancer la lecture directement
  const [heroMovie, setHeroMovie] = useState<GroupedMedia | null>(null)
  const [heroTrailerKey, setHeroTrailerKey] = useState<string | null>(null) // 🎬 Trailer YouTube
  // Bumped when a sheet closes or « Continuer le visionnage » asks: reloads that row and Ma liste
  const [refreshKey, setRefreshKey] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [filteredMovies, setFilteredMovies] = useState<GroupedMedia[]>([])

  // The sheet named by the address (/films?fiche=<id>), once the films are there
  const openLinkedMovie = useCallback((movie: GroupedMedia) => {
    setAutoPlay(false)
    setSelectedMovie(movie)
  }, [])
  const linkedSheet = useLinkedSheet({
    sheetKind: 'film',
    ready: !loading && movies.length > 0,
    items: movies,
    idOf: movieId,
    open: openLinkedMovie,
  })
  
  const loadMovies = useCallback(async (silent = false) => {
    let status: number | null = null
    try {
      if (!silent) setLoading(true)
      
      const response = await sessionFetch(MOVIES_ROUTE)
      status = response.status
      const result = await response.json()
      
      if (!response.ok || !result.success) {
        throw new Error('Erreur chargement films')
      }
      
      const movieList: GroupedMedia[] = result.media || []
      if (!silent) console.log(`✅ ${movieList.length} films chargés`)
      
      setMovies(movieList)
      setLoadFailure(null)
      
      if (!silent) {
        // Featured at random among the 10 latest available films with a wide picture
        const recentWithBackdrop = sortLatestAvailableFirst(movieList.filter(m => m.backdrop_url))
          .slice(0, 10)
        
        if (recentWithBackdrop.length > 0) {
          const randomIndex = Math.floor(Math.random() * recentWithBackdrop.length)
          setHeroMovie(recentWithBackdrop[randomIndex])
        }
      }
    } catch (error) {
      if (!silent) console.error('❌ Erreur chargement films:', error)
      setLoadFailure(describeLoadFailure(MOVIES_ROUTE, status, error))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadMovies()
  }, [loadMovies])

  // Nothing to show because the load failed (films already shown stay)
  const showLoadError = !loading && movies.length === 0 && loadFailure !== null
  useShownFailureReport({
    shown: showLoadError,
    message: FILMS_LOAD_ERROR,
    failure: loadFailure,
    kind: 'page',
    context: 'Films',
  })

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadMovies(true)
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [loadMovies])

  useEffect(() => {
    if (!heroMovie) {
      setHeroTrailerKey(null)
      return
    }
    
    const timeoutId = setTimeout(async () => {
      if (heroMovie.trailer_url) {
        const key = extractYoutubeId(heroMovie.trailer_url)
        if (key) {
          setHeroTrailerKey(key)
          return
        }
      }

      // Fallback: TMDB
      if (!heroMovie.tmdb_id) {
        setHeroTrailerKey(null)
        return
      }

      try {
        const response = await sessionFetch(`/api/trailer?tmdb_id=${heroMovie.tmdb_id}&type=movie`)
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
    }, 2000)
    
    return () => clearTimeout(timeoutId)
  }, [heroMovie])
  
  // Fonction de mélange aléatoire (shuffle)
  function shuffleArray<T>(array: T[]): T[] {
    const shuffled = [...array]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    return shuffled
  }

  // Recherche intelligente (Titre, Acteurs, Réalisateur, Genre)
  function handleSearch(query: string) {
    setSearchQuery(query)
    
    if (!query || query.length < 2) {
      setFilteredMovies([])
      return
    }

    const normalizedQuery = normalizeString(query)
    const queryWords = normalizedQuery.split(/\s+/)

    const scoredResults = movies.map(movie => {
      let score = 0

      // 1. Titre (Priorité absolue)
      const normalizedTitle = normalizeString(movie.title)
      const titleSimilarity = similarity(normalizedQuery, normalizedTitle)
      if (titleSimilarity > 0.6) score += titleSimilarity * 20
      if (normalizedTitle.includes(normalizedQuery)) score += 15

      // 2. Titre original
      if (movie.original_title) {
        const normalizedOriginal = normalizeString(movie.original_title)
        if (normalizedOriginal.includes(normalizedQuery)) score += 10
      }

      // 3. Mots clés dans le titre
      queryWords.forEach(word => {
        if (word.length >= 3 && normalizedTitle.includes(word)) score += 5
      })

      // 4. Acteurs (Cast)
      if (movie.movie_cast && Array.isArray(movie.movie_cast)) {
        movie.movie_cast.slice(0, 10).forEach((actor) => {
          if (actor.name) {
            const normalizedActor = normalizeString(actor.name)
            if (normalizedActor.includes(normalizedQuery)) score += 8
          }
        })
      }

      // 5. Réalisateur
      if (movie.director) {
        const directorName = typeof movie.director === 'string' 
          ? movie.director 
          : (typeof movie.director === 'object' && movie.director !== null && 'name' in movie.director)
            ? String(movie.director.name)
            : null
        if (directorName) {
          const normalizedDirector = normalizeString(directorName)
          if (normalizedDirector.includes(normalizedQuery)) score += 8
        }
      }

      // 6. Genre
      if (movie.genres) {
        movie.genres.forEach((genre: any) => {
          const genreName = typeof genre === 'string' ? genre : genre.name
          if (genreName) {
            const normalizedGenre = normalizeString(genreName)
            if (normalizedGenre.includes(normalizedQuery)) score += 5
          }
        })
      }

      // 7. Année
      if (movie.year && movie.year.toString() === normalizedQuery) {
        score += 10
      }

      return { movie, score }
    })

    const filtered = scoredResults
      .filter(r => r.score > 1)
      .sort((a, b) => b.score - a.score)
      .map(r => r.movie)

    setFilteredMovies(filtered)
  }
  
  // Afficher TOUS les films, même sans poster (placeholder utilisé)
  const validMovies = useMemo(() => 
    movies.filter(m => m.tmdb_id), // Uniquement ceux identifiés sur TMDB
    [movies]
  )
  
  // « Derniers ajouts »: the latest films to become watchable first (DISPONIBLE-1),
  // by arrival (created_at) while their availability time is unknown
  const recentMovies = useMemo(() => 
    sortLatestAvailableFirst(validMovies).slice(0, 30),
    [validMovies]
  )
  
  // Mélanger les films les mieux notés (une seule fois quand movies change)
  const topRated = useMemo(() => {
    const allTopRated = [...validMovies]
      .filter(m => m.rating && m.rating >= 7)
      .sort((a, b) => (b.rating || 0) - (a.rating || 0))
      .slice(0, 60)
    return shuffleArray(allTopRated).slice(0, 30)
  }, [validMovies])
  
  // Utiliser le système de classification intelligent (mémorisé)
  // Chaque film sera dans maximum 2 catégories
  const topGenres = useMemo(() => {
    const genreGroups = groupMoviesByCategories(validMovies)
    
    // Mélanger les films dans chaque catégorie
    Object.keys(genreGroups).forEach(genre => {
      genreGroups[genre] = shuffleArray(genreGroups[genre])
    })
    
    // Sélectionner TOUTES les catégories qui ont au moins 3 films
    return selectTopCategories(genreGroups, 99) // Pas de limite sur le nombre de catégories
  }, [validMovies])
  
  // Compter les films uniques affichés
  const notDisplayedCount = useMemo(() => {
    const displayedMovieIds = new Set<string>()
    recentMovies.forEach(m => displayedMovieIds.add(m.id))
    topRated.forEach(m => displayedMovieIds.add(m.id))
    topGenres.forEach(({ movies: genreMovies }) => genreMovies.forEach(m => displayedMovieIds.add(m.id)))
    return validMovies.length - displayedMovieIds.size
  }, [validMovies, recentMovies, topRated, topGenres])
  
  // La lecture est maintenant gérée directement par la modale MovieModal
  // qui ouvre le lecteur vidéo intégré
  
  if (loading) {
    return (
      <div className={styles.loading}>
        <div className={styles.spinner}></div>
        <p>Chargement des films...</p>
      </div>
    )
  }
  
  if (showLoadError) {
    return (
      <div className={styles.empty} role="alert">
        <h1>{FILMS_LOAD_ERROR}</h1>
        <p>Réessayez dans un instant.</p>
        <button type="button" className={styles.retry} onClick={() => loadMovies()}>
          Réessayer
        </button>
      </div>
    )
  }

  if (validMovies.length === 0) {
    return (
      <div className={styles.empty}>
        <h1>Aucun film trouvé</h1>
        <p>Lancez un scan depuis la page Admin.</p>
      </div>
    )
  }
  
  return (
    <>
      <Header 
        movies={validMovies} 
        onMovieClick={setSelectedMovie} 
        onSearch={handleSearch}
      />
      
      <main className={styles.main}>
        {searchQuery.length >= 2 ? (
          <SearchResultsGrid 
            movies={filteredMovies} 
            query={searchQuery}
            onMovieClick={setSelectedMovie}
          />
        ) : (
          <>
            {heroMovie && (
              <HeroSection 
                movie={{ ...heroMovie, trailerKey: heroTrailerKey }} 
                onPlayClick={() => setSelectedMovie(heroMovie)}
                onInfoClick={() => setSelectedMovie(heroMovie)}
                forceMute={!!selectedMovie}
              />
            )}
            
            <div className={styles.content}>
              {/* Carrousel: Continuer le visionnage (FILMS uniquement) */}
              <ContinueWatchingRow 
                onMovieClick={(movie) => {
                  setAutoPlay(false)
                  setSelectedMovie(movie)
                }}
                onMoviePlay={(movie) => {
                  setSelectedMovie(movie)
                  setAutoPlay(true)
                }}
                onRefresh={() => setRefreshKey(k => k + 1)}
                refreshKey={refreshKey}
                filter="movies"
              />
              
              {/* Carrousel: Ma liste (favoris) */}
              <FavoritesRow 
                onMovieClick={setSelectedMovie}
                refreshKey={refreshKey}
              />
              
            <div className={styles.rows}>
            {/* Carrousel: À découvrir (aléatoire) */}
            <RandomMoviesRow 
              movies={validMovies}
              onMovieClick={setSelectedMovie}
            />
            
            {recentMovies.length > 0 && (
              <MovieRow
                title="Derniers ajouts"
                movies={recentMovies}
                onMovieClick={setSelectedMovie}
              />
            )}
            
            {topRated.length > 0 && (
              <MovieRow
                title="Mieux notés"
                movies={topRated}
                onMovieClick={setSelectedMovie}
              />
            )}
            
            {/* 🔧 OPTIMISATION: Lazy loading des rangées de genre */}
            {topGenres.map(({ genre, movies }, index) => (
              <div key={genre}>
                <LazyMovieRow
                  title={genre}
                  movies={movies}
                  onMovieClick={setSelectedMovie}
                />
                <div className={styles.separator}></div>
              </div>
            ))}
            
            {/* Section "Tous les films" - lazy loaded car en bas de page */}
            {validMovies.length > 0 && (
              <LazyMovieRow
                title="Tous les films"
                movies={validMovies}
                onMovieClick={setSelectedMovie}
              />
            )}
            </div>
          </div>
          </>
        )}
      
      {selectedMovie && (
        <MovieModal
          movie={selectedMovie}
          onClose={() => {
            setSelectedMovie(null)
            linkedSheet.clearSheetParam()
            setAutoPlay(false) // Réinitialiser l'autoplay
            setRefreshKey(k => k + 1) // 🔄 Rafraîchir le carrousel "Continuer le visionnage"
          }}
          onPlayClick={() => {}} // Non utilisé, géré en interne par la modale
          autoPlay={autoPlay} // Passer l'état autoPlay à la modale
        />
      )}
      <SheetNotice visible={linkedSheet.unavailable} onDismiss={linkedSheet.dismissNotice} />
      </main>
    </>
  )
}