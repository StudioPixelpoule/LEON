'use client'

/**
 * Admin shell: left column with the four entries, page title and temporary
 * sub-tabs, and the content area where the current views are placed as is.
 * Navigation is plain links: the chosen entry and sub-tab live in the address.
 */

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useAuth } from '@/contexts/AuthContext'
import {
  ADMIN_SECTIONS,
  adminHref,
  sectionLocation,
  type AdminLocation,
} from '@/lib/admin-navigation'
import styles from './AdminShell.module.css'

interface AdminShellProps {
  location: AdminLocation
  children: ReactNode
}

/** Build version read on /api/health; null while unknown or when the call fails */
function useBuildVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch('/api/health', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) return
        const data: unknown = await response.json()
        const value = (data as { version?: unknown } | null)?.version
        if (typeof value === 'string' && value.trim() !== '') setVersion(value)
      } catch (error) {
        // The version is a courtesy: the shell shows nothing when it cannot be read
        if ((error as Error).name !== 'AbortError') {
          console.warn('[ADMIN] Version unavailable:', error)
        }
      }
    }

    load()
    return () => controller.abort()
  }, [])

  return version
}

export function AdminShell({ location, children }: AdminShellProps) {
  const version = useBuildVersion()
  const { signOut } = useAuth()
  const { section, tab: activeTab } = location

  // Same sign-out as the site header: AuthContext handles the session refresh
  // and the arrival on the login page, without a return address
  const handleSignOut = async () => {
    await signOut()
  }

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <Link href="/films" className={styles.brandName}>
            LEON
          </Link>
          <p className={styles.brandSub}>Administration</p>
        </div>

        <nav aria-label="Administration" className={styles.nav}>
          <ul className={styles.navList}>
            {ADMIN_SECTIONS.map((entry) => {
              const active = entry === section
              return (
                <li key={entry.slug}>
                  <Link
                    href={adminHref(sectionLocation(entry))}
                    className={styles.navLink}
                    aria-current={active ? 'page' : undefined}
                  >
                    <span className={styles.marker} aria-hidden="true" />
                    {entry.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        <div className={styles.footer}>
          <ul className={styles.footerList}>
            <li>
              <Link href="/films" className={styles.footerLink}>
                Retour à LEON
              </Link>
            </li>
            <li>
              <button type="button" className={styles.footerLink} onClick={handleSignOut}>
                Se déconnecter
              </button>
            </li>
          </ul>
          {version && <p className={styles.version}>Version {version}</p>}
        </div>
      </aside>

      <main className={styles.content}>
        <div className={styles.contentInner}>
          {section.tabs.length > 0 && (
            <header className={styles.pageHeader}>
              <h1 className={styles.pageTitle}>{section.label}</h1>
              <nav aria-label={`Sections de ${section.label}`}>
                <ul className={styles.tabList}>
                  {section.tabs.map((tab) => (
                    <li key={tab.slug}>
                      <Link
                        href={adminHref({ section, tab })}
                        className={styles.tabLink}
                        aria-current={tab === activeTab ? 'page' : undefined}
                      >
                        {tab.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </header>
          )}
          {children}
        </div>
      </main>
    </div>
  )
}
