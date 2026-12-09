/**
 * The test email of the admin (« M'envoyer un courriel d'essai »): the shared
 * layout with a few posters of the catalogue, so that Lionel can check his
 * Resend key (COURRIELS-0) and the deliverability score at mail-tester.com.
 *
 * It goes to the signed-in administrator's own address, or to one address of
 * mail-tester.com, and nowhere else.
 */

import { randomBytes } from 'crypto'
import { createSupabaseAdmin } from '@/lib/supabase'
import { tmdbImageUrl } from '@/lib/images/tmdb-image'
import { SITE_URL } from './config'
import { isTmdbImage, listUnsubscribeHeaders, unsubscribePageUrl } from './links'
import { renderEmail, type EmailPoster, type RenderedEmail } from './template'

export { MAIL_TESTER_PATTERN, parseTestDestination, type TestDestination } from './test-destination'

export const TEST_EMAIL_SUBJECT = 'Les nouveautés de la semaine sur LEON (essai)'

const SAMPLE_POSTER_COUNT = 6
/** Posters are shown about 160 px wide: TMDB's 342 px size covers 2x screens. */
const POSTER_REQUEST_WIDTH = 342

/** A token that matches no account: the unsubscribe links of an outside test lead nowhere. */
export function inertUnsubscribeToken(): string {
  return randomBytes(32).toString('hex')
}

interface MediaRow {
  title: string | null
  year: number | null
  poster_url: string | null
}

/**
 * Up to six posters of recently added films, read from the catalogue. An
 * empty list when the catalogue cannot be read: the email is then sent
 * without its grid, which still tests the key.
 */
export async function samplePosters(): Promise<EmailPoster[]> {
  try {
    const { data, error } = await createSupabaseAdmin()
      .from('media')
      .select('title, year, poster_url')
      .like('poster_url', 'https://image.tmdb.org/%')
      .order('created_at', { ascending: false })
      .limit(SAMPLE_POSTER_COUNT * 2)

    if (error || !data) {
      console.error(`[EMAIL] test email: catalogue unreadable: ${error?.code ?? 'unknown'}`)
      return []
    }

    return (data as MediaRow[])
      .filter((row): row is MediaRow & { title: string; poster_url: string } => Boolean(row.title && row.poster_url))
      .map((row) => ({
        title: row.title,
        year: row.year,
        imageUrl: tmdbImageUrl(row.poster_url, 'poster', POSTER_REQUEST_WIDTH),
        // A sheet has no address of its own yet: the posters lead to the films
        href: `${SITE_URL}/films`,
      }))
      .filter((poster) => isTmdbImage(poster.imageUrl))
      .slice(0, SAMPLE_POSTER_COUNT)
  } catch (error) {
    console.error(`[EMAIL] test email: catalogue unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
    return []
  }
}

export interface TestEmail extends RenderedEmail {
  subject: string
  headers: Record<string, string>
}

/**
 * The test email, laid out like the Friday digest, with its unsubscribe link
 * and one-click headers (mail-tester.com checks them).
 */
export function buildTestEmail(posters: EmailPoster[], unsubscribeToken: string): TestEmail {
  const rendered = renderEmail({
    preheader: 'Un aperçu du résumé du vendredi, avec quelques films du catalogue.',
    title: 'Les nouveautés de la semaine',
    intro: 'Ceci est un courriel d’essai envoyé depuis l’administration. Il montre la mise en page du résumé du vendredi, avec quelques films ajoutés récemment.',
    posters,
    reason: 'Tu reçois ce courriel d’essai parce qu’il a été demandé depuis l’administration de LEON.',
    unsubscribeUrl: unsubscribePageUrl(unsubscribeToken),
  })

  return {
    ...rendered,
    subject: TEST_EMAIL_SUBJECT,
    headers: listUnsubscribeHeaders(unsubscribeToken),
  }
}
