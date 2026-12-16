/**
 * The email « LEON est à jour » (ALERTES-1), for Lionel, once per new
 * version put online: pure, from the versions and the pull requests merged
 * between them to a subject, HTML and plain text.
 *
 *   Subject   « LEON est à jour (9a05a8d) »
 *   Title     LEON EST À JOUR
 *   Words     the version, when it started (Toronto time)
 *   List      the pull requests merged since the version announced before,
 *             each a link to GitHub; « la liste n'a pas pu être lue » when
 *             GitHub did not answer (the version alone)
 */

import { SITE_URL } from '@/lib/email/config'
import type { RenderedEmail } from '@/lib/email/template'
import { renderNotice, type NoticeLink } from './notice-layout'
import { torontoDateTime } from './toronto'

export const REPOSITORY_URL = 'https://github.com/StudioPixelpoule/LEON'
/** A longer list is cut, the comparison page shows everything. */
export const MAX_LISTED_PULL_REQUESTS = 30

export interface MergedPullRequest {
  number: number
  title: string
}

export interface ReleaseEmailInput {
  version: string
  previousVersion: string
  startedAt: Date
  /** null when GitHub could not be read */
  pullRequests: MergedPullRequest[] | null
}

export interface ReleaseEmail extends RenderedEmail {
  subject: string
}

export const RELEASE_REASON =
  'Tu reçois ce courriel parce que tu es l’administrateur de LEON. Un courriel à chaque nouvelle version mise en ligne.'

export function pullRequestUrl(number: number): string {
  return `${REPOSITORY_URL}/pull/${number}`
}

export function compareUrl(previous: string, current: string): string {
  return `${REPOSITORY_URL}/compare/${previous}...${current}`
}

export function buildReleaseEmail(input: ReleaseEmailInput): ReleaseEmail {
  const when = torontoDateTime(input.startedAt)
  const first = `La version ${input.version} est en service depuis ${when} (heure de Toronto).`

  let list: { heading: string; links: NoticeLink[]; empty?: string } | null
  const paragraphs = [first]
  if (input.pullRequests === null) {
    list = null
    paragraphs.push('La liste des changements n’a pas pu être lue sur GitHub : seule la version est connue.')
  } else {
    const shown = input.pullRequests.slice(0, MAX_LISTED_PULL_REQUESTS)
    const links = shown.map((pr) => ({ text: `#${pr.number} ${pr.title}`, href: pullRequestUrl(pr.number) }))
    const hidden = input.pullRequests.length - shown.length
    if (hidden > 0) links.push({ text: `Et ${hidden} autres, sur GitHub`, href: compareUrl(input.previousVersion, input.version) })
    list = {
      heading: `Ce qui a changé depuis la version ${input.previousVersion}`,
      links,
      empty: 'Aucune pull request fusionnée entre les deux versions.',
    }
  }

  const rendered = renderNotice({
    title: 'LEON est à jour',
    preheader: first,
    paragraphs,
    facts: [
      { label: 'Version', value: input.version },
      { label: 'Précédente', value: input.previousVersion },
      { label: 'En service', value: `${when.replace(/^le /, '')} (Toronto)` },
    ],
    list,
    button: { label: 'Ouvrir LEON', href: SITE_URL },
    reason: RELEASE_REASON,
  })

  return { ...rendered, subject: `LEON est à jour (${input.version})` }
}
