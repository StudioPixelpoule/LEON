import { defineConfig, devices } from '@playwright/test'
import path from 'path'
import dotenv from 'dotenv'

// Charger les variables de test
dotenv.config({ path: path.resolve(__dirname, '..', '.env.test') })

const baseURL = process.env.TEST_BASE_URL || 'http://localhost:3000'

// Detecter un vrai CI (pas Cursor IDE qui set CI=1)
const isRealCI = !!process.env.GITHUB_ACTIONS || !!process.env.GITLAB_CI

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: isRealCI,
  retries: isRealCI ? 1 : 0,
  // GitHub runners have 4 cores: 3 browsers, 1 core left for the Next.js server
  workers: isRealCI ? 3 : undefined,
  reporter: isRealCI ? 'github' : 'list',
  timeout: 30_000,

  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  projects: [
    // Projet de setup : authentification
    {
      name: 'setup',
      testDir: '.',
      testMatch: /global-setup\.ts/,
      teardown: 'cleanup',
    },
    {
      name: 'cleanup',
      testDir: '.',
      testMatch: /global-teardown\.ts/,
    },

    // Tests authentification (SANS logout — le logout invalide tous les tokens Supabase)
    {
      name: 'auth',
      testDir: './tests/auth',
      testIgnore: ['**/logout.spec.ts'],
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'] },
    },

    // Logout tourne EN DERNIER car signOut() invalide toutes les sessions Supabase
    // ('auth' is a dependency too: with several workers, its tests that reuse the
    // saved sessions would otherwise run while the logout invalidates them)
    {
      name: 'auth-logout',
      testDir: './tests/auth',
      testMatch: /logout\.spec\.ts/,
      dependencies: ['setup', 'auth', 'api', 'user', 'admin'],
      use: { ...devices['Desktop Chrome'] },
    },

    // Tests API (avec navigateur pour les cookies Supabase)
    {
      name: 'api',
      testDir: './tests/api',
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: path.resolve(__dirname, '.auth/user.json'),
      },
    },

    // Tests principaux (avec auth user) — hors player
    {
      name: 'user',
      testDir: './tests',
      testIgnore: ['**/auth/**', '**/admin/**', '**/api/**', '**/player/**'],
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: path.resolve(__dirname, '.auth/user.json'),
      },
    },

    // Tests player (timeout plus long pour le transcodage HLS)
    {
      name: 'player',
      testDir: './tests/player',
      dependencies: ['setup'],
      timeout: 120_000,
      use: {
        ...devices['Desktop Chrome'],
        storageState: path.resolve(__dirname, '.auth/user.json'),
      },
    },

    // Tests admin
    {
      name: 'admin',
      testDir: './tests/admin',
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: path.resolve(__dirname, '.auth/admin.json'),
      },
    },
  ],

  // Local: dev server. GitHub: the production build made by the workflow
  // (`next build` runs as its own step), which answers without compiling on demand.
  webServer: {
    command: isRealCI ? 'npx next start --port 3000' : 'npx next dev --port 3000',
    url: baseURL,
    cwd: path.resolve(__dirname, '..'),
    // Tests never call Have I Been Pwned (lib/pwned-password.ts)
    env: { PWNED_PASSWORD_CHECK: 'off' },
    reuseExistingServer: !isRealCI,
    timeout: 120_000,
  },
})
