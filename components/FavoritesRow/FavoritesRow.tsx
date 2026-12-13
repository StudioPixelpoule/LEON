/**
 * FavoritesRow - "Ma liste": the signed-in user's favourite films, as a row of
 * the Films page. Films only (?type=movie): a click opens the film sheet, and
 * the series of « Ma liste » belong to the Ma liste page, not to this row.
 */

'use client'

import { useEffect, useState, memo } from 'react'
import MovieRow from '@/components/MovieRow/MovieRow'
import { useAuth } from '@/contexts/AuthContext'
import type { GroupedMedia } from '@/app/api/media/grouped/route'
import { sessionFetch } from '@/lib/session-client'

interface FavoritesRowProps {
  onMovieClick: (movie: GroupedMedia) => void
  refreshKey?: number
}

function FavoritesRowComponent({ onMovieClick, refreshKey = 0 }: FavoritesRowProps) {
  const { user } = useAuth()
  const [favorites, setFavorites] = useState<GroupedMedia[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const fetchFavorites = async () => {
      try {
        let url = '/api/favorites?type=movie'
        if (user?.id) {
          url += `&userId=${encodeURIComponent(user.id)}`
        }
        
        const response = await sessionFetch(url)
        
        if (response.ok) {
          const data = await response.json()
          setFavorites(data.favorites || [])
        }
      } catch (error) {
        console.error('[FAVORITES] Erreur chargement:', error)
      } finally {
        setLoading(false)
      }
    }

    fetchFavorites()
  }, [refreshKey, user?.id])

  // Nothing while loading for the first time, nor without favourites
  if (loading) return null

  return <MovieRow title="Ma liste" movies={favorites} onMovieClick={onMovieClick} />
}

export default memo(FavoritesRowComponent)
