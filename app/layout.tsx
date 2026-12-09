import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import { GeistSans } from 'geist/font/sans'
import '@/styles/globals.css'
import { AuthProvider } from '@/contexts/AuthContext'
import { UploadProvider } from '@/components/admin/uploads/UploadProvider'

/*
 * Fonts are served by LEON itself (no Google Fonts call at build or run time):
 * - Geist, variable font from the `geist` package, for all text (--font-geist-sans)
 * - Archivo Expanded Black (width 125, weight 900, SIL OFL, licence next to the
 *   file), Latin subset, for the featured film title and very large titles only.
 *   Preloaded (14 KB): the featured film title is the first thing on Films and
 *   Séries, and must not flash from the fallback font to Archivo.
 * styles/tokens.css turns them into --font-sans and --font-display.
 */
const archivoExpanded = localFont({
  src: '../styles/fonts/ArchivoExpanded-Black.woff2',
  weight: '900',
  style: 'normal',
  display: 'swap',
  preload: true,
  variable: '--font-archivo-expanded',
})

const fontVariables = `${GeistSans.variable} ${archivoExpanded.variable}`

// Viewport séparé pour Next.js 14+
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover', // Important pour Safari iOS - utilise tout l'écran
}

export const metadata: Metadata = {
  title: 'LEON - Médiathèque Personnelle',
  description: 'Webapp minimaliste de médiathèque personnelle - Pixel Poule',
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icon.png', type: 'image/png' },
    ],
    apple: '/apple-icon.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'LEON',
  },
  // Autres meta tags pour mobile
  other: {
    'mobile-web-app-capable': 'yes',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="fr" className={fontVariables}>
      <head>
        {/* Every poster and backdrop comes straight from TMDB */}
        <link rel="preconnect" href="https://image.tmdb.org" />
      </head>
      <body>
        <AuthProvider>
          {/* Uploads go on from the admin to the catalogue and back (TÉLÉVERSEMENT-4); empty until an administrator opens the admin */}
          <UploadProvider>
            {children}
          </UploadProvider>
        </AuthProvider>
      </body>
    </html>
  )
}



