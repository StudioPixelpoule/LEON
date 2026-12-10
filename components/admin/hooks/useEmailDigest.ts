/**
 * Data of the Courriel screen (COURRIELS-2b), on the routes of
 * app/api/admin/email-digest:
 * - GET the edition being prepared, the week just gone and the history;
 * - PUT « Enregistrer », POST suspend / resume / reset: each answers the
 *   screen as it now stands;
 * - POST preview: the email of the draft, saved or not, nothing written;
 * - POST send-preview: the same email to the administrator only;
 * - GET search: titles of the catalogue.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { sessionFetch } from '@/lib/session-client'
import type { CatalogueTitleView, DigestDraft, DigestScreenView } from '@/lib/admin-email'

export const DIGEST_URL = '/api/admin/email-digest'
export const PREVIEW_URL = '/api/admin/email-digest/preview'
export const SEND_PREVIEW_URL = '/api/admin/email-digest/send-preview'
export const SEARCH_URL = '/api/admin/email-digest/search'

const NETWORK_MESSAGE = 'Connexion impossible. Vérifiez votre réseau, puis réessayez.'
const SERVER_MESSAGE = 'Une erreur est survenue. Réessayez dans un instant.'

export type DigestStatus = 'loading' | 'ready' | 'missing' | 'failed'

export interface ActionResult {
  ok: boolean
  message: string
}

export type PreviewResult = { kind: 'email'; subject: string; html: string } | { kind: 'empty' } | { kind: 'failed'; message: string }

interface ScreenAnswer extends Partial<Omit<DigestScreenView, 'setup'>> {
  success?: boolean
  setup?: 'ready' | 'missing'
  message?: string
}

async function readJson<T>(response: Response): Promise<T | null> {
  return (await response.json().catch(() => null)) as T | null
}

function isScreen(answer: ScreenAnswer | null): answer is ScreenAnswer & DigestScreenView {
  return Boolean(answer?.success && answer.setup === 'ready' && answer.edition && Array.isArray(answer.history))
}

export function useEmailDigest() {
  const [status, setStatus] = useState<DigestStatus>('loading')
  const [view, setView] = useState<DigestScreenView | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  /** Reads a screen answer; true when it was one. */
  const accept = useCallback((answer: ScreenAnswer | null): boolean => {
    if (!mounted.current) return false
    if (answer?.success && answer.setup === 'missing') {
      setStatus('missing')
      setView(null)
      return true
    }
    if (isScreen(answer)) {
      setView({ setup: 'ready', now: answer.now, edition: answer.edition, recent: answer.recent ?? null, pool: answer.pool ?? [], history: answer.history })
      setStatus('ready')
      return true
    }
    return false
  }, [])

  const load = useCallback(async () => {
    try {
      const response = await sessionFetch(DIGEST_URL, { cache: 'no-store' })
      if (!accept(await readJson<ScreenAnswer>(response)) && mounted.current) setStatus('failed')
    } catch {
      if (mounted.current) setStatus('failed')
    }
  }, [accept])

  useEffect(() => { void load() }, [load])

  async function change(method: 'PUT' | 'POST', body: unknown, done: string): Promise<ActionResult> {
    try {
      const response = await sessionFetch(DIGEST_URL, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const answer = await readJson<ScreenAnswer>(response)
      if (response.ok && accept(answer)) return { ok: true, message: done }
      return { ok: false, message: answer?.message || SERVER_MESSAGE }
    } catch {
      return { ok: false, message: NETWORK_MESSAGE }
    }
  }

  const save = (draft: DigestDraft) => change('PUT', draft, 'Le résumé partira avec vos choix.')
  const suspend = (sendAt: string) => change('POST', { action: 'suspend', sendAt }, 'Aucun résumé ne partira cette semaine.')
  const resume = (sendAt: string) => change('POST', { action: 'resume', sendAt }, 'Le résumé partira vendredi.')
  const reset = (sendAt: string) => change('POST', { action: 'reset', sendAt }, 'Le résumé est de nouveau celui que LEON prépare.')

  const preview = useCallback(async (draft: DigestDraft): Promise<PreviewResult> => {
    try {
      const response = await sessionFetch(PREVIEW_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      })
      const answer = await readJson<{ success?: boolean; empty?: boolean; subject?: string; html?: string; message?: string }>(response)
      if (response.ok && answer?.success && answer.empty) return { kind: 'empty' }
      if (response.ok && answer?.success && typeof answer.html === 'string') {
        return { kind: 'email', subject: answer.subject ?? '', html: answer.html }
      }
      return { kind: 'failed', message: answer?.message || SERVER_MESSAGE }
    } catch {
      return { kind: 'failed', message: NETWORK_MESSAGE }
    }
  }, [])

  async function sendPreview(draft: DigestDraft): Promise<ActionResult> {
    try {
      const response = await sessionFetch(SEND_PREVIEW_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      })
      const answer = await readJson<{ success?: boolean; message?: string }>(response)
      return { ok: response.ok && answer?.success === true, message: answer?.message || SERVER_MESSAGE }
    } catch {
      return { ok: false, message: NETWORK_MESSAGE }
    }
  }

  const search = useCallback(async (query: string): Promise<CatalogueTitleView[] | null> => {
    try {
      const response = await sessionFetch(`${SEARCH_URL}?q=${encodeURIComponent(query)}`, { cache: 'no-store' })
      const answer = await readJson<{ success?: boolean; titles?: CatalogueTitleView[] }>(response)
      return response.ok && answer?.success && Array.isArray(answer.titles) ? answer.titles : null
    } catch {
      return null
    }
  }, [])

  return { status, view, reload: load, save, suspend, resume, reset, preview, sendPreview, search }
}
