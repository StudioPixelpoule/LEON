'use client'

/**
 * The uploads in the header of the site (TÉLÉVERSEMENT-4): a small pill,
 * for an administrator only and only while a file is being sent or paused,
 * with the progress and a link to the upload panel of the Médiathèque.
 *
 * Loaded on demand by components/Header/Header.tsx, once there is something
 * to show: the pages of the other users never carry it. The words are the
 * ones of the shell of the admin (indicatorText), shortened for the header.
 */

import Link from 'next/link'
import { ArrowUp } from 'lucide-react'
import { ADMIN_SECTIONS, adminHref, sectionLocation } from '@/lib/admin-navigation'
import { headerIndicator } from '@/lib/uploads/upload-text'
import { useNow, useUploads } from './UploadProvider'
import styles from './HeaderUploadIndicator.module.css'

const LIBRARY_SECTION = ADMIN_SECTIONS.find((section) => section.slug === 'mediatheque') ?? ADMIN_SECTIONS[0]
const LIBRARY_HREF = adminHref(sectionLocation(LIBRARY_SECTION))

export default function HeaderUploadIndicator() {
  const uploads = useUploads()
  const items = uploads?.snapshot.items ?? []
  const now = useNow(items.some((item) => item.status === 'retrying'))
  const indicator = headerIndicator(items, now)
  if (!uploads || !indicator) return null
  const label = `${indicator.label}. Voir les envois`

  return (
    <Link
      href={LIBRARY_HREF}
      className={styles.link}
      onClick={() => uploads.requestPanel()}
      aria-label={label}
      title={label}
    >
      <span className={styles.pill} data-still={indicator.still ? 'true' : undefined}>
        <ArrowUp size={14} strokeWidth={1.75} aria-hidden="true" className={styles.icon} />
        <span className={styles.text} aria-hidden="true">{indicator.short}</span>
        {indicator.percent !== null && (
          <span className={styles.bar} aria-hidden="true">
            <span className={styles.fill} style={{ width: `${indicator.percent}%` }} />
          </span>
        )}
      </span>
    </Link>
  )
}
