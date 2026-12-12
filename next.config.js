const { withSentryConfig } = require('@sentry/nextjs')
const fs = require('fs')
const path = require('path')

// Récupérer les infos de version
let gitCommit = 'dev'
let buildDate = new Date().toISOString()

// 1. Essayer de lire build-info.json (créé par GitHub Actions)
try {
  const buildInfoPath = path.join(__dirname, 'build-info.json')
  if (fs.existsSync(buildInfoPath)) {
    const buildInfo = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'))
    gitCommit = buildInfo.sha?.slice(0, 7) || 'dev'
    buildDate = buildInfo.date || buildDate
    console.log(`📦 Build info: ${gitCommit} @ ${buildDate}`)
  }
} catch (e) {
  console.log('⚠️ Could not read build-info.json:', e.message)
}

// 2. Fallback: variables d'environnement
if (gitCommit === 'dev' && process.env.BUILD_SHA) {
  gitCommit = process.env.BUILD_SHA.slice(0, 7)
}

// 3. Fallback: git en dev local
if (gitCommit === 'dev') {
  try {
    const { execSync } = require('child_process')
    gitCommit = execSync('git rev-parse --short HEAD').toString().trim()
  } catch {
    // Pas de git disponible
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  images: {
    // Utiliser remotePatterns (domains est deprecated)
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'image.tmdb.org',
        pathname: '/t/p/**',
      },
    ],
    formats: ['image/webp'], // Optimisation WebP
    // srcset candidate widths. TMDB images use a custom loader
    // (components/TmdbImage) and never reach the Next.js optimizer; these
    // lists only decide which widths the browser can pick from. imageSizes
    // are exactly the TMDB widths of lib/images/tmdb-image.ts, so the width
    // the browser asks for is the TMDB size it gets (checked by a unit test).
    imageSizes: [45, 92, 154, 185, 300, 342, 500, 780],
    deviceSizes: [640, 750, 828, 1080, 1280, 1920],
  },
  
  // Activer l'instrumentation pour Sentry
  experimental: {
    instrumentationHook: true,
  },
  
  // Variables d'environnement de build (accessibles côté client)
  env: {
    NEXT_PUBLIC_BUILD_SHA: gitCommit,
    NEXT_PUBLIC_BUILD_DATE: buildDate,
    // Error reporting to Sentry (lib/sentry-switch.ts): fixed for good by the
    // build. « on » only where the build had it (the Docker image); any other
    // build is « off », and setting the variable when starting it changes nothing.
    NEXT_PUBLIC_LEON_SENTRY: process.env.NEXT_PUBLIC_LEON_SENTRY === 'on' ? 'on' : 'off',
    // The DSN is written into the code only by a build with the switch « on »
    // (the Docker image, which gets it from deploy.yml). Any other build gets
    // an empty one, even when its .env holds the DSN: no DSN in its code.
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_LEON_SENTRY === 'on'
      ? (process.env.NEXT_PUBLIC_SENTRY_DSN || '')
      : '',
  },
  
  // Public sign-up is closed: old links to /register land on the login page
  async redirects() {
    return [{ source: '/register', destination: '/login', permanent: false }]
  },

  // Headers de sécurité
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-XSS-Protection', value: '1; mode=block' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ]
    }]
  },
}

// Configuration Sentry
const sentryWebpackPluginOptions = {
  // Organisation et projet Sentry
  org: 'pixel-poule',
  project: 'leon',
  
  // The build sends nothing to Sentry, wherever it runs (the Docker image,
  // GitHub's tests, a computer): no source maps are made or uploaded, and no
  // release is created. The old options hideSourceMaps,
  // disableServerWebpackPlugin and disableClientWebpackPlugin are ignored by
  // @sentry/nextjs 10, which otherwise generates source maps on its own.
  sourcemaps: { disable: true },
  release: { create: false, finalize: false },

  // Désactiver le télémétrie
  telemetry: false,

  // Ne pas échouer le build si Sentry n'est pas accessible
  silent: true,
}

module.exports = withSentryConfig(nextConfig, sentryWebpackPluginOptions)