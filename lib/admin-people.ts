/**
 * Admin Personnes screen (ADMIN-5): the state, activity, actions and French
 * sentences of each line, and the two account rules the deletion route
 * shares with the screen. Pure: no database, no clock (the caller passes
 * `now`), so every rule is tested on its own.
 *
 * Same definitions as the dashboard (lib/admin-overview.ts):
 * - test accounts (address starting with `e2e-`) are never shown;
 * - someone watches "now" when one of their positions, past 30 seconds,
 *   moved less than 5 minutes ago.
 */

import { ACTIVE_PLAYBACK_WINDOW_MS, isTestAccount } from '@/lib/admin-overview'
import { numberInWords } from '@/lib/admin-overview-text'
import type { AdminUser, InProgressItem, LastWatched } from '@/types/admin'

/** Same lower bound as the former /api/stats/watching: a position under 30 s is not a playback */
export const MIN_PLAYBACK_POSITION_SECONDS = 30

export const PEOPLE_FOOTER =
  'Les comptes de test ne sont pas affichés. Supprimer un compte efface ses favoris, ses positions de lecture, son historique et ses demandes de films.'

const FRENCH = 'fr-FR'

// ─── Accounts (shared with the route) ───────────────────────────────────────

/** Name shown for an account: the metadata name, else the part of the address before @ */
export function accountDisplayName(metadata: Record<string, unknown>, email: string | null): string {
  for (const key of ['display_name', 'full_name', 'name']) {
    const value = metadata[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  const local = email?.split('@')[0]?.trim()
  return local || 'Cette personne'
}

/** An account is activated once its address is confirmed or it has signed in once */
export function isActivatedAccount(account: { email_confirmed_at?: string | null; last_sign_in_at?: string | null }): boolean {
  return Boolean(account.email_confirmed_at) || Boolean(account.last_sign_in_at)
}

// ─── Lines of the screen ────────────────────────────────────────────────────

export type PersonAction = 'resend' | 'cancel-invitation' | 'delete'
export type DeletionMode = 'delete' | 'invitation'

export interface PersonState {
  label: string
  /** Signal colour (Rouille pixel) for an invitation never accepted */
  tone: 'signal' | 'neutral'
}

/** People shown: test accounts are left out */
export function visiblePeople(users: AdminUser[]): AdminUser[] {
  return users.filter((user) => !isTestAccount(user.email))
}

export function personName(user: Pick<AdminUser, 'display_name' | 'email'>): string {
  return accountDisplayName({ display_name: user.display_name }, user.email)
}

/** "3 décembre", with the year when it is not the current one */
export function formatDay(iso: string, now: number, timeZone?: string): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const yearOf = (value: Date) => Number(new Intl.DateTimeFormat(FRENCH, { year: 'numeric', timeZone }).format(value))
  const sameYear = yearOf(date) === yearOf(new Date(now))
  return new Intl.DateTimeFormat(FRENCH, {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' as const }),
    timeZone,
  }).format(date)
}

export function personState(user: AdminUser, now: number, timeZone?: string): PersonState {
  if (user.is_admin) return { label: 'Administrateur', tone: 'neutral' }
  if (user.invitation_pending) {
    const day = user.invited_at ? formatDay(user.invited_at, now, timeZone) : null
    return { label: day ? `Invitation envoyée le ${day}` : 'Invitation envoyée', tone: 'signal' }
  }
  return { label: 'Compte actif', tone: 'neutral' }
}

/** "Dune", "Kaamelott (S1E3)" */
export function titleText(watched: Pick<LastWatched, 'title' | 'episode'>): string {
  return watched.episode ? `${watched.title} (${watched.episode})` : watched.title
}

function isPlayingNow(item: InProgressItem, now: number): boolean {
  if (!(item.position > MIN_PLAYBACK_POSITION_SECONDS)) return false
  const updatedAt = Date.parse(item.updated_at)
  if (Number.isNaN(updatedAt)) return false
  const age = now - updatedAt
  return age >= 0 && age < ACTIVE_PLAYBACK_WINDOW_MS
}

/** What the person watches right now (most recent playback), null otherwise */
export function watchingNow(user: AdminUser, now: number): Pick<LastWatched, 'title' | 'episode'> | null {
  const playing = user.in_progress_items
    .filter((item) => isPlayingNow(item, now))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0]
  if (!playing) return null
  if (playing.media_type === 'episode') {
    return {
      title: playing.series_title || playing.title,
      episode: playing.season_number !== undefined && playing.episode_number !== undefined
        ? `S${playing.season_number}E${playing.episode_number}`
        : null,
    }
  }
  return { title: playing.title, episode: null }
}

/** "Activité" column: watching now, else the last title seen, else whether they ever signed in */
export function personActivity(user: AdminUser, now: number, timeZone?: string): string {
  const playing = watchingNow(user, now)
  if (playing) return `regarde ${titleText(playing)}`
  if (user.last_watched) {
    const day = formatDay(user.last_watched.at, now, timeZone)
    return day ? `${titleText(user.last_watched)}, ${day}` : titleText(user.last_watched)
  }
  if (!user.last_sign_in_at) return 'Pas encore connecté'
  return 'Rien regardé pour le moment'
}

/** Actions of a line: none on oneself or an administrator */
export function personActions(user: AdminUser): PersonAction[] {
  if (user.is_self || user.is_admin) return []
  if (user.invitation_pending) return ['resend', 'cancel-invitation']
  return ['delete']
}

// ─── Title-sentence ─────────────────────────────────────────────────────────

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** "Douze personnes.", "Une personne.", "24 personnes." */
export function peopleHeadline(count: number): string {
  if (count <= 0) return "Personne n'a de compte."
  if (count === 1) return 'Une personne.'
  return `${capitalize(numberInWords(count, true))} personnes.`
}

function joinFrench(parts: string[]): string {
  if (parts.length <= 1) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} et ${parts[parts.length - 1]}`
}

/** Grey sentence: who watches what right now */
export function watchingSentence(people: AdminUser[], now: number): string {
  const clauses = people.flatMap((user) => {
    const playing = watchingNow(user, now)
    return playing ? [`${personName(user)} regarde ${titleText(playing)}`] : []
  })
  if (clauses.length === 0) return 'Personne ne regarde en ce moment.'
  return `${joinFrench(clauses)}.`
}

// ─── Deletion and cancellation ──────────────────────────────────────────────

export interface DeletionPreview {
  name: string
  activated: boolean
  favorites: number
  positions: number
  history: number
  requests: number
}

function countText(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count > 1 ? pluralForm : singular}`
}

export function deletionQuestion(name: string, mode: DeletionMode): string {
  return mode === 'invitation' ? `Annuler l'invitation de ${name} ?` : `Supprimer le compte de ${name} ?`
}

export function deletionConfirmLabel(name: string, mode: DeletionMode): string {
  return mode === 'invitation' ? `Annuler l'invitation de ${name}` : `Supprimer le compte de ${name}`
}

/** What will be erased, read from the preview, and that it cannot be undone */
export function deletionConsequences(preview: DeletionPreview, mode: DeletionMode): string {
  const parts = [
    preview.favorites > 0 ? countText(preview.favorites, 'favori', 'favoris') : null,
    preview.positions > 0 ? countText(preview.positions, 'position de lecture', 'positions de lecture') : null,
    preview.history > 0 ? countText(preview.history, "ligne d'historique", "lignes d'historique") : null,
    preview.requests > 0 ? countText(preview.requests, 'demande de film', 'demandes de films') : null,
  ].filter((part): part is string => part !== null)

  const lead = mode === 'invitation'
    ? "Le compte jamais activé est supprimé et le lien de l'invitation ne fonctionnera plus."
    : 'Le compte est supprimé : la personne ne pourra plus se connecter.'
  const erased = parts.length > 0
    ? ` Seront aussi effacés : ${joinFrench(parts)}.`
    : ' Aucun favori, aucune lecture et aucune demande à effacer.'
  return `${lead}${erased} C'est irréversible.`
}

// ─── Positions (« Lectures en cours », former Utilisateurs sub-tab) ─────────

export function positionsLabel(count: number): string {
  return `Lectures en cours (${count})`
}

export function positionTitle(item: InProgressItem): string {
  if (item.media_type === 'episode' && item.series_title) {
    const episode = item.season_number !== undefined && item.episode_number !== undefined
      ? `S${item.season_number}E${item.episode_number}`
      : null
    return titleText({ title: item.series_title, episode })
  }
  return item.title
}

export function positionQuestion(item: InProgressItem, name: string): string {
  return `Retirer ${positionTitle(item)} des lectures en cours de ${name} ? La position de lecture est effacée, le titre reste dans le catalogue.`
}
