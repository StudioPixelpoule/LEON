'use client'

import { createContext, useContext, useEffect, useState, useCallback, useMemo, ReactNode } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { User, Session, SupabaseClient } from '@supabase/supabase-js'
import { useRouter } from 'next/navigation'
import { postLoginDestination } from '@/lib/safe-redirect'
import { sessionEndsOnPurpose, sessionStarted } from '@/lib/session-client'
import { AUTH_MESSAGES, authErrorForLog, authErrorMessage, isKnownAuthError } from '@/lib/auth-errors'

type AuthContextType = {
  user: User | null
  session: Session | null
  loading: boolean
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
  /** Reads the account again (after a change of name on the "Paramètres" page) */
  refreshUser: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

// Créer le client Supabase pour le navigateur (avec fallback pour le SSR/build)
const createClient = (): SupabaseClient | null => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  
  // Si les variables ne sont pas définies (pendant le build), retourner null
  if (!supabaseUrl || !supabaseAnonKey) {
    return null
  }
  
  return createBrowserClient(supabaseUrl, supabaseAnonKey)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [supabase] = useState<SupabaseClient | null>(() => createClient())
  const router = useRouter()

  useEffect(() => {
    // Si pas de client Supabase (build time), ne rien faire
    if (!supabase) {
      setLoading(false)
      return
    }

    // Récupérer la session initiale avec gestion d'erreur
    const getSession = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        setSession(session)
        setUser(session?.user ?? null)
      } catch (error) {
        console.error('[AUTH] Erreur récupération session:', error)
        setSession(null)
        setUser(null)
      } finally {
        setLoading(false)
      }
    }

    getSession()

    // Écouter les changements d'authentification
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        setSession(session)
        setUser(session?.user ?? null)
        setLoading(false)

        if (event === 'SIGNED_OUT') {
          router.push('/login')
        }
      }
    )

    return () => {
      subscription.unsubscribe()
    }
  }, [supabase, router])

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) {
      console.error('[AUTH] sign-in: Supabase is not configured')
      return { error: AUTH_MESSAGES.unavailable }
    }

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (error) {
        // The member reads French; the logs keep Supabase's error, without the address
        const log = isKnownAuthError(error) ? console.warn : console.error
        log('[AUTH] sign-in refused:', authErrorForLog(error))
        return { error: authErrorMessage(error) }
      }

      sessionStarted()
      // Back to the page that sent here (?redirect=...), when it is a path
      // inside LEON; the home page otherwise
      router.push(postLoginDestination(window.location.search))
      router.refresh()
      return { error: null }
    } catch (error) {
      console.error('[AUTH] sign-in failed:', authErrorForLog(error))
      return { error: authErrorMessage(error) }
    }
  }, [supabase, router])

  const signOut = useCallback(async () => {
    if (!supabase) return

    // From here on a refused request is expected, not an expired session:
    // this function takes the browser to the login page, without a way back
    sessionEndsOnPurpose()
    const { error } = await supabase.auth.signOut()
    // Supabase could not be reached: the session is still there
    if (error) {
      const { data } = await supabase.auth.getSession()
      if (data.session) sessionStarted()
    }
    router.push('/login')
    router.refresh()
  }, [supabase, router])

  const refreshUser = useCallback(async () => {
    if (!supabase) return
    // A renewed session carries the account as it is now; onAuthStateChange
    // then hands it to every screen (the header shows the new name)
    const { error } = await supabase.auth.refreshSession()
    if (error) console.warn('[AUTH] account not read again:', authErrorForLog(error, { withText: false }))
  }, [supabase])

  const value = useMemo(() => ({
    user, session, loading, signIn, signOut, refreshUser
  }), [user, session, loading, signIn, signOut, refreshUser])

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

