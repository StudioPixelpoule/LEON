/**
 * Database access for LEON's server: the one Supabase client allowed to read
 * and write the tables and the storage.
 *
 * Only the server reaches the database. Every table and storage access goes
 * through createSupabaseAdmin() (service-role key, row level security
 * bypassed), so each route checks access in its own code first: requireAuth
 * or requireAdmin (lib/api-auth.ts), and a filter on the signed-in user for
 * that user's own rows (favourites, positions, history, requests,
 * preferences).
 *
 * The public (anon) key is for signing in only
 * (Supabase Auth): AuthContext and lib/session-client.ts in the browser,
 * middleware.ts and app/api/auth/* on the server. It has no right on the
 * tables (migration 20261211_security_base.sql), and this module exports no
 * client built on it, so it cannot be used for data by mistake.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js'

// One client per process, created on first use (never at import: the build
// imports the routes without the service-role key)
let supabaseAdmin: SupabaseClient | null = null

export function createSupabaseAdmin(): SupabaseClient {
  if (supabaseAdmin) return supabaseAdmin

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl) {
    console.error('[SUPABASE] NEXT_PUBLIC_SUPABASE_URL manquante — impossible de créer le client serveur')
    throw new Error('NEXT_PUBLIC_SUPABASE_URL non configurée')
  }
  if (!supabaseServiceKey) {
    console.error('[SUPABASE] SUPABASE_SERVICE_ROLE_KEY manquante — impossible de créer le client admin')
    throw new Error('SUPABASE_SERVICE_ROLE_KEY non configurée')
  }

  supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  })
  return supabaseAdmin
}

// Types TypeScript pour la base de données
// Importés depuis les types générés par Supabase CLI
// Pour régénérer : npm run gen:types
import type { Database } from './database.types'
export type { Database }

// Types dérivés des tables Supabase
export type Media = Database['public']['Tables']['media']['Row']
export type MediaInsert = Database['public']['Tables']['media']['Insert']
export type MediaUpdate = Database['public']['Tables']['media']['Update']
export type Profile = Database['public']['Tables']['profiles']['Row']
export type PlaybackPosition = Database['public']['Tables']['playback_positions']['Row']
export type Favorite = Database['public']['Tables']['favorites']['Row']

// Type pour rétrocompatibilité
export type MediaType = 'movie' | 'tv'

// Type Download (non géré par la génération automatique si table absente)
export type Download = {
  id: string
  user_id: string
  media_id: string
  downloaded_at: string
  file_size: bigint | null
}
