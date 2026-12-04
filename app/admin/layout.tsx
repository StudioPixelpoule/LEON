/**
 * Admin layout: Geist (served by LEON from the `geist` package through
 * next/font/local, no Google Fonts call) and the admin colour tokens.
 * Applies to /admin only; the rest of the site keeps app/layout.tsx.
 */

import type { ReactNode } from 'react'
import { GeistSans } from 'geist/font/sans'
import tokens from '@/components/admin/shell/adminTokens.module.css'

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className={`${GeistSans.className} ${tokens.root}`}>{children}</div>
}
