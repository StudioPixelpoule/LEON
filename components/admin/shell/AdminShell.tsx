'use client'

/**
 * Admin shell: left column with the four entries, page title and temporary
 * sub-tabs, and the content area where the current views are placed as is.
 * Navigation is plain links: the chosen entry and sub-tab live in the address.
 * Under the entries, the indicator of the uploads in progress (TÉLÉVERSEMENT-2),
 * shown only while there are some.
 * Under 800px the column becomes a compact bar (MENU-MOBILE): the brand on one
 * line, the entries on one line that scrolls sideways, and the way back, the
 * sign-out and the version after the content. Same markup, reordered in CSS.
 */

import { useEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { useAuth } from '@/contexts/AuthContext'
import {
  ADMIN_SECTIONS,
  adminHref,
  sectionLocation,
  type AdminLocation,
} from '@/lib/admin-navigation'
import { formatCount, onlineSince, shortVersion } from '@/lib/admin-overview-text'
import { UploadIndicator } from '@/components/admin/uploads/UploadIndicator'
import styles from './AdminShell.module.css'

/** Slug of the entry that shows the conversion queue counter */
const TRANSCODE_SECTION_SLUG = 'transcodage'
const QUEUE_DESCRIPTION_ID = 'admin-transcode-queue'

interface AdminShellProps {
  location: AdminLocation
  /** Conversions in progress plus waiting (from /api/admin/overview); hidden at 0 or unknown */
  queueSize?: number | null
  /** Build version and process start (from /api/admin/overview); nothing shown while unknown */
  build?: { version: string; startedAt: string } | null
  children: ReactNode
}

export function AdminShell({ location, queueSize = null, build = null, children }: AdminShellProps) {
  const { signOut } = useAuth()
  const { section, tab: activeTab } = location
  const since = build ? onlineSince(build.startedAt) : null
  const navListRef = useRef<HTMLUListElement>(null)

  // Under 800px the entries scroll sideways: bring the active one into view,
  // clear of the fade on the right edge. Only the list moves, never the page;
  // on a wide screen the list does not scroll and nothing happens.
  useEffect(() => {
    const list = navListRef.current
    const current = list?.querySelector('[aria-current="page"]')
    if (!list || !current) return
    const style = getComputedStyle(list)
    const listBox = list.getBoundingClientRect()
    const box = current.getBoundingClientRect()
    const start = listBox.left + (parseFloat(style.paddingLeft) || 0)
    const end = listBox.right - (parseFloat(style.paddingRight) || 0)
    if (box.right > end) list.scrollLeft += box.right - end
    else if (box.left < start) list.scrollLeft -= start - box.left
  }, [section])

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
          <ul ref={navListRef} className={styles.navList}>
            {ADMIN_SECTIONS.map((entry) => {
              const active = entry === section
              const count = entry.slug === TRANSCODE_SECTION_SLUG && queueSize && queueSize > 0 ? queueSize : null
              return (
                <li key={entry.slug}>
                  <Link
                    href={adminHref(sectionLocation(entry))}
                    className={styles.navLink}
                    aria-current={active ? 'page' : undefined}
                    aria-describedby={count !== null ? QUEUE_DESCRIPTION_ID : undefined}
                  >
                    <span className={styles.marker} aria-hidden="true" />
                    {entry.label}
                    {/* The label keeps its accessible name; the count is given as a description */}
                    {count !== null && <span className={styles.navCount} aria-hidden="true">{formatCount(count)}</span>}
                  </Link>
                  {count !== null && (
                    <span id={QUEUE_DESCRIPTION_ID} hidden>
                      {count === 1 ? '1 conversion dans la file' : `${formatCount(count)} conversions dans la file`}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          <div className={styles.uploads}>
            <UploadIndicator />
          </div>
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
          {build && (
            <div className={styles.build}>
              <p>Version {shortVersion(build.version)}</p>
              {since && <p>{since}</p>}
            </div>
          )}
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
