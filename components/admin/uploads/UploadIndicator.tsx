'use client'

/**
 * Indicator of the uploads in the column of the admin shell (TÉLÉVERSEMENT-2):
 * « Envoi 2 sur 5, 43 % », the wait before a new try, the pause, or what came
 * out once nothing is left to send. A link back to the panel of the
 * Médiathèque. Nothing without uploads, or outside the admin page.
 */

import Link from 'next/link'
import { ADMIN_SECTIONS, adminHref, sectionLocation } from '@/lib/admin-navigation'
import { percentOf } from '@/lib/uploads/prepare'
import { indicatorText } from '@/lib/uploads/upload-text'
import { useNow, useUploads } from './UploadProvider'
import styles from './UploadIndicator.module.css'

const LIBRARY_SECTION = ADMIN_SECTIONS.find((section) => section.slug === 'mediatheque') ?? ADMIN_SECTIONS[0]

export function UploadIndicator() {
  const uploads = useUploads()
  const items = uploads?.snapshot.items ?? []
  const now = useNow(items.some((item) => item.status === 'retrying'))
  const text = indicatorText(items, now)
  if (!uploads || text === null) return null
  const active = items.some((item) => item.status === 'sending' || item.status === 'retrying' || item.status === 'cancelling')
  const sending = items.find((item) => item.status === 'sending')
  const percent = sending ? percentOf(sending.received, sending.size) : null

  return (
    <div className={styles.indicator}>
      <Link
        href={adminHref(sectionLocation(LIBRARY_SECTION))}
        className={styles.link}
        onClick={() => uploads.requestPanel()}
        aria-label={`${text}. Voir les envois`}
      >
        <span className={styles.marker} data-active={active ? 'true' : undefined} aria-hidden="true" />
        <span className={styles.text}>{text}</span>
      </Link>
      {percent !== null && (
        <span className={styles.bar} aria-hidden="true">
          <span className={styles.fill} style={{ width: `${percent}%` }} />
        </span>
      )}
    </div>
  )
}
