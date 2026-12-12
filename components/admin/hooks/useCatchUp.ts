'use client'

/**
 * "Rechercher les fichiers oubliés" of the Médiathèque: starts the catch-up
 * (POST /api/admin/catch-up), then follows it (GET, every 2 seconds) until
 * its figures come. A catch-up already running when the page opens, or when
 * the button is pressed, is followed the same way.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { nasOnlyMessage } from '@/lib/nas-only'
import { sessionFetch } from '@/lib/session-client'
import { catchUpProgressSentence, catchUpSentence } from '@/lib/admin-library'
import type { CatchUpState } from '@/lib/catch-up/catch-up'

export const CATCH_UP_URL = '/api/admin/catch-up'
const POLL_MS = 2000

const START_FAILED = 'La recherche n’a pas pu démarrer.'
const NO_RESULT = 'La recherche s’est interrompue avant son bilan.'

interface CatchUpAnswer {
  catchUp?: CatchUpState
  error?: string
}

interface UseCatchUpReturn {
  /** A catch-up is running and followed */
  running: boolean
  /** What to say under the button: progress, refusal, figures; null when nothing */
  text: string | null
  start: () => Promise<void>
}

/** The state of the catch-up; null when it cannot be read */
async function readState(): Promise<CatchUpState | null> {
  try {
    const response = await sessionFetch(CATCH_UP_URL, { cache: 'no-store', credentials: 'include' })
    const answer = (await response.json()) as CatchUpAnswer
    if (!response.ok || !answer.catchUp) throw new Error(answer.error || `HTTP ${response.status}`)
    return answer.catchUp
  } catch (error) {
    console.warn('[ADMIN] Catch-up state not read:', error)
    return null
  }
}

export function useCatchUp(onFinished: () => void): UseCatchUpReturn {
  const [running, setRunning] = useState(false)
  const [text, setText] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)
  // A refusal stays shown while the catch-up that caused it runs
  const refusal = useRef<string | null>(null)
  const finished = useRef(onFinished)
  finished.current = onFinished

  /** Shows the state; while it runs, reads it again (the last one known when a reading fails) */
  const follow = useCallback(function follow(state: CatchUpState) {
    if (timer.current) clearTimeout(timer.current)
    if (state.isRunning) {
      setRunning(true)
      setText(refusal.current ?? catchUpProgressSentence(state.step))
      timer.current = setTimeout(async () => {
        const next = await readState()
        if (mounted.current) follow(next ?? state)
      }, POLL_MS)
      return
    }
    refusal.current = null
    setRunning(false)
    setText(state.result ? catchUpSentence(state.result) : NO_RESULT)
    finished.current()
  }, [])

  useEffect(() => {
    mounted.current = true
    // A catch-up started earlier (another tab, a reload) is followed too
    void readState().then((state) => {
      if (mounted.current && state?.isRunning) follow(state)
    })
    return () => {
      mounted.current = false
      if (timer.current) clearTimeout(timer.current)
    }
  }, [follow])

  const start = useCallback(async () => {
    setRunning(true)
    setText(catchUpProgressSentence(null))
    try {
      const response = await sessionFetch(CATCH_UP_URL, { method: 'POST', credentials: 'include' })
      const answer = (await response.json()) as CatchUpAnswer
      if (!mounted.current) return
      // Outside the NAS nothing started: the refusal is said where the progress would be
      const offNas = nasOnlyMessage(answer)
      if (offNas) {
        setRunning(false)
        setText(offNas)
        return
      }
      if (!answer.catchUp || (!response.ok && response.status !== 409)) throw new Error(answer.error || `HTTP ${response.status}`)
      refusal.current = response.status === 409 ? answer.error ?? null : null
      follow(answer.catchUp)
    } catch (error) {
      console.warn('[ADMIN] Catch-up not started:', error)
      if (!mounted.current) return
      setRunning(false)
      setText(START_FAILED)
    }
  }, [follow])

  return { running, text, start }
}
