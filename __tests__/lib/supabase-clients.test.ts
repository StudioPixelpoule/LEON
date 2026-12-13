/**
 * Only LEON's server reaches the tables and the storage (SÉCURITÉ-BASE).
 *
 * - lib/supabase.ts gives no client built on the public key: its one client is
 *   the service-role one.
 * - The public key (NEXT_PUBLIC_SUPABASE_ANON_KEY) appears only in the files
 *   that sign people in, and none of them reads a table, the storage or a
 *   database function with it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'

const createClient = vi.hoisted(() => vi.fn((url: string, key: string) => ({ url, key })))
vi.mock('@supabase/supabase-js', () => ({ createClient }))

const ROOT = path.resolve(__dirname, '../..')

/** The files allowed to use the public key: Supabase Auth only */
const AUTH_ONLY_FILES = [
  'app/api/auth/change-password/route.ts',
  'app/api/auth/forgot-password/route.ts',
  'app/api/auth/set-password/route.ts',
  'contexts/AuthContext.tsx',
  'lib/session-client.ts',
  'middleware.ts',
]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) ? [full] : []
  })
}

function relative(file: string): string {
  return path.relative(ROOT, file).split(path.sep).join('/')
}

describe('lib/supabase.ts', () => {
  const saved = { ...process.env }

  beforeEach(() => {
    vi.resetModules()
    createClient.mockClear()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'public-key'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key'
  })

  afterEach(() => {
    process.env = { ...saved }
  })

  it('exports the service-role client and no other client', async () => {
    const module = await import('@/lib/supabase')
    const functions = Object.entries(module).filter(([, value]) => typeof value === 'function').map(([name]) => name)
    expect(functions).toEqual(['createSupabaseAdmin'])
    expect(module).not.toHaveProperty('supabase')
    expect(module).not.toHaveProperty('createSupabaseClient')
  })

  it('creates nothing at import, then one client with the service-role key', async () => {
    const { createSupabaseAdmin } = await import('@/lib/supabase')
    expect(createClient).not.toHaveBeenCalled()

    const first = createSupabaseAdmin()
    const second = createSupabaseAdmin()
    expect(second).toBe(first)
    expect(createClient).toHaveBeenCalledTimes(1)
    expect(createClient.mock.calls[0][1]).toBe('service-role-key')
  })

  it('refuses to fall back to the public key when the service-role key is missing', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { createSupabaseAdmin } = await import('@/lib/supabase')
    expect(() => createSupabaseAdmin()).toThrow('SUPABASE_SERVICE_ROLE_KEY')
    expect(createClient).not.toHaveBeenCalled()
  })
})

describe('the public key is for signing in only', () => {
  const files = ['app', 'lib', 'components', 'contexts']
    .flatMap((dir) => sourceFiles(path.join(ROOT, dir)))
    .concat(path.join(ROOT, 'middleware.ts'))

  it('appears only in the sign-in files', () => {
    const users = files.filter((file) => readFileSync(file, 'utf8').includes('NEXT_PUBLIC_SUPABASE_ANON_KEY')).map(relative)
    expect(users.sort()).toEqual([...AUTH_ONLY_FILES].sort())
  })

  it.each(AUTH_ONLY_FILES)('%s reaches no table, storage or database function', (file) => {
    const source = readFileSync(path.join(ROOT, file), 'utf8')
    expect(source).not.toMatch(/\.from\(\s*['"`]/)
    expect(source).not.toMatch(/\.storage\b/)
    expect(source).not.toMatch(/\.rpc\(/)
  })
})
