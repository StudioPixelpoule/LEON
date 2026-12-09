/**
 * Admin layout: the admin colour tokens. Geist is set once for the whole site
 * by app/layout.tsx (served by LEON from the `geist` package, no Google Fonts
 * call); the admin tokens read the shared values of styles/tokens.css.
 * Applies to /admin only.
 */

import type { ReactNode } from 'react'
import tokens from '@/components/admin/shell/adminTokens.module.css'

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className={tokens.root}>{children}</div>
}
