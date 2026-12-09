/**
 * Header - Navigation principale avec recherche intégrée
 * Accès admin discret : Ctrl+Shift+A (Cmd+Shift+A sur Mac)
 */

'use client'

import { useEffect, useState, useRef } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { usePathname, useRouter } from 'next/navigation'
import { User, Settings, LogOut, Shield, Heart, MessageSquarePlus } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import HeaderSearch from './HeaderSearch'
import { MediaRequestModal } from '@/components/MediaRequestModal/MediaRequestModal'
import { useUploads } from '@/components/admin/uploads/UploadProvider'
import type { GroupedMedia } from '@/app/api/media/grouped/route'
import type { SeriesSummary } from '@/types/media'
import styles from './Header.module.css'

// Uploads under way (TÉLÉVERSEMENT-4): loaded on demand, only once an
// administrator has something being sent or paused; never for other users
const HeaderUploadIndicator = dynamic(() => import('@/components/admin/uploads/HeaderUploadIndicator'), { ssr: false })

// Liste des emails admin (doit correspondre à middleware.ts)
const ADMIN_EMAILS = ['theboxoflio@gmail.com']

interface HeaderProps {
  movies?: GroupedMedia[]
  onMovieClick?: (movie: GroupedMedia) => void
  series?: SeriesSummary[]
  onSeriesClick?: (series: SeriesSummary) => void
  onSearch?: (query: string) => void
}

export default function Header({ movies, onMovieClick, series, onSeriesClick, onSearch }: HeaderProps) {
  const pathname = usePathname()
  const router = useRouter()
  const { user, signOut } = useAuth()
  const uploadsUnderWay = useUploads()?.snapshot.unfinished ?? false
  const [menuOpen, setMenuOpen] = useState(false)
  const [requestModalOpen, setRequestModalOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  
  // Utiliser soit movies soit series selon ce qui est fourni
  const items = movies || series
  const onItemClick = onMovieClick || onSeriesClick

  // Over the featured film the header is see-through; once the page scrolls it
  // turns opaque so that rows never show through it. Body is the scrolling box
  // (html and body are height: 100% in globals.css), so listen in capture
  // and read both scroll positions.
  useEffect(() => {
    const updateScrolled = () => {
      setScrolled(Math.max(window.scrollY, document.body.scrollTop) > 8)
    }
    updateScrolled()
    document.addEventListener('scroll', updateScrolled, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', updateScrolled, { capture: true })
  }, [])

  // Fermer le menu si on clique en dehors
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }

    if (menuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [menuOpen])

  const handleAdminAccess = () => {
    setMenuOpen(false)
    router.push('/admin')
  }

  const handleSettings = () => {
    setMenuOpen(false)
    // TODO: implémenter les paramètres
    console.log('[HEADER] Paramètres à venir')
  }

  const handleLogout = async () => {
    setMenuOpen(false)
    await signOut()
  }
  
  // Extraire le nom affiché de l'utilisateur
  const displayName = user?.user_metadata?.display_name || user?.email?.split('@')[0] || 'Utilisateur'
  const userEmail = user?.email || ''
  const isAdmin = userEmail && ADMIN_EMAILS.includes(userEmail.toLowerCase())
  
  return (
    <header className={`${styles.header} ${scrolled ? styles.scrolled : ''}`}>
      <div className={styles.container}>
        <Link href="/films" className={styles.logo}>
          LEON
          <span className={styles.logoMark} aria-hidden="true" />
        </Link>

        <nav className={styles.nav} aria-label="Catalogue">
          <Link
            href="/films"
            className={pathname === '/films' ? styles.navLinkActive : styles.navLink}
            aria-current={pathname === '/films' ? 'page' : undefined}
          >
            Films
          </Link>
          <Link
            href="/series"
            className={pathname === '/series' ? styles.navLinkActive : styles.navLink}
            aria-current={pathname === '/series' ? 'page' : undefined}
          >
            Séries
          </Link>
          <Link
            href="/ma-liste"
            className={pathname === '/ma-liste' ? styles.navLinkActive : styles.navLink}
            aria-current={pathname === '/ma-liste' ? 'page' : undefined}
          >
            Ma liste
          </Link>
        </nav>

        <div className={styles.actions}>
          {items && onItemClick && (
            <HeaderSearch
              movies={items as GroupedMedia[]}
              onMovieClick={onItemClick as (movie: GroupedMedia) => void}
              isSeries={!!series}
              onSearch={onSearch}
            />
          )}

          {uploadsUnderWay && <HeaderUploadIndicator />}

          {/* Bouton demande de film/série */}
          <button
            className={styles.iconButton}
            onClick={() => setRequestModalOpen(true)}
            aria-label="Demander un film ou une série"
            title="Demander un film ou une série"
          >
            <MessageSquarePlus size={20} strokeWidth={1.5} aria-hidden="true" />
          </button>

          {/* Avatar utilisateur avec menu */}
          <div className={styles.userMenu} ref={menuRef}>
            <button
              className={styles.iconButton}
              onClick={() => setMenuOpen(!menuOpen)}
              aria-label="Menu utilisateur"
              aria-expanded={menuOpen}
            >
              <User size={20} strokeWidth={1.5} aria-hidden="true" />
            </button>

            {menuOpen && (
              <div className={styles.dropdown}>
                <div className={styles.dropdownHeader}>
                  <div className={styles.avatarLarge}>
                    <User size={24} />
                  </div>
                  <div className={styles.userInfo}>
                    <p className={styles.userName}>{displayName}</p>
                    <p className={styles.userEmail}>{userEmail}</p>
                  </div>
                </div>

                <div className={styles.dropdownDivider} />

                <Link href="/ma-liste" className={styles.menuItem} onClick={() => setMenuOpen(false)}>
                  <Heart size={18} />
                  <span>Ma liste</span>
                </Link>

                <button className={styles.menuItem} onClick={handleSettings}>
                  <Settings size={18} />
                  <span>Paramètres</span>
                </button>

                {isAdmin && (
                  <>
                    <div className={styles.dropdownDivider} />
                    <button className={styles.menuItem} onClick={handleAdminAccess}>
                      <Shield size={18} />
                      <span>Administration</span>
                    </button>
                  </>
                )}

                <div className={styles.dropdownDivider} />

                <button className={styles.menuItem} onClick={handleLogout}>
                  <LogOut size={18} />
                  <span>Déconnexion</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal demande de film/série */}
      <MediaRequestModal
        isOpen={requestModalOpen}
        onClose={() => setRequestModalOpen(false)}
      />
    </header>
  )
}


