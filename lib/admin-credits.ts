/**
 * "Générique" section of a series' detail window (ADMIN-4C): the rules and
 * the French wording of what the former Génériques sub-tab
 * (components/admin/views/CreditsSettingsView) did for one series. Pure:
 * no request, no clock.
 *
 * The setting is the length of the end credits: when that much time is left
 * in an episode, the player offers the next one. GET /api/credits-duration
 * gives an episode the duration of its season if one is set, otherwise the
 * duration of the series, otherwise 45 seconds. The admin writes through
 * /api/admin/credits-settings (POST to set, DELETE to remove), keyed by the
 * series title (show_name) and the season (null for the whole series),
 * exactly as the former sub-tab did.
 */

import { countLabel } from '@/lib/admin-overview-text'

export const CREDITS_SETTINGS_URL = '/api/admin/credits-settings'

/** Duration used when neither the season nor the series has one (app/api/credits-duration) */
export const SYSTEM_CREDITS_SECONDS = 45

export const CREDITS_TITLE = 'Générique'
export const CREDITS_HELP =
  "Durée du générique de fin : quand il reste ce temps dans un épisode, LEON propose le suivant. Une saison sans réglage prend celui de la série, sinon 45 secondes."
export const CREDITS_FORMAT_ERROR = 'Écrivez une durée en secondes (90) ou en minutes et secondes (1:30).'
export const CREDITS_LOADING = 'Lecture du générique…'
export const CREDITS_UNAVAILABLE = 'Le réglage du générique est indisponible pour le moment.'

/** A row of series_credits_settings, as the route answers it */
export interface CreditsSetting {
  id?: string
  show_name: string
  season_number: number | null
  credits_duration: number
  timing_source?: string
  updated_at?: string
}

/** What GET /api/series/[id] answers (200 with the ready seasons, 503 with the pending ones only) */
export interface SeriesSeasonsAnswer {
  serie?: { seasons?: Array<{ season: number }>; pendingSeasons?: Array<{ season: number }> }
  pendingSeasons?: Array<{ season: number }>
}

/** One line of the section: the whole series (season null) or one season */
export interface CreditsLine {
  season: number | null
  label: string
  /** Duration set for that line, null when none */
  own: number | null
  /** Duration the player uses for that line */
  effective: number
  /** Where the effective duration comes from when the line has none */
  inherited: 'series' | 'system' | null
}

// ─── Durations ──────────────────────────────────────────────────────────────

/** "90", "1:30" or "01:30" → seconds; null when the text is not a duration */
export function parseCreditsDuration(text: string): number | null {
  const value = text.trim()
  if (/^\d{1,4}$/.test(value)) return Number.parseInt(value, 10)
  const match = value.match(/^(\d{1,3}):([0-5]\d)$/)
  if (match) return Number.parseInt(match[1], 10) * 60 + Number.parseInt(match[2], 10)
  return null
}

/** 90 → "1:30", 45 → "0:45" */
export function formatCreditsDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

// ─── Seasons and lines ──────────────────────────────────────────────────────

/** Every season of the series, ready or awaiting its conversion, in order */
export function seasonsOf(answer: SeriesSeasonsAnswer | null): number[] {
  const seasons = [
    ...(answer?.serie?.seasons ?? []),
    ...(answer?.serie?.pendingSeasons ?? []),
    ...(answer?.pendingSeasons ?? []),
  ].map((entry) => entry.season)
  return Array.from(new Set(seasons.filter((season) => Number.isInteger(season)))).sort((a, b) => a - b)
}

/** "Saison 2" */
export function seasonLabel(season: number): string {
  return `Saison ${season}`
}

function settingFor(settings: CreditsSetting[], season: number | null): CreditsSetting | undefined {
  return settings.find((setting) => setting.season_number === season)
}

/**
 * The line of the whole series, then one line per season. A season that has
 * a setting but is no longer in the catalogue keeps its line, so its setting
 * can still be removed.
 */
export function creditsLines(settings: CreditsSetting[], seasons: number[]): CreditsLine[] {
  const series = settingFor(settings, null)?.credits_duration ?? null
  const lines: CreditsLine[] = [{
    season: null,
    label: 'Toute la série',
    own: series,
    effective: series ?? SYSTEM_CREDITS_SECONDS,
    inherited: series === null ? 'system' : null,
  }]
  const withSettings = settings
    .map((setting) => setting.season_number)
    .filter((season): season is number => season !== null)
  const allSeasons = Array.from(new Set([...seasons, ...withSettings])).sort((a, b) => a - b)
  for (const season of allSeasons) {
    const own = settingFor(settings, season)?.credits_duration ?? null
    lines.push({
      season,
      label: seasonLabel(season),
      own,
      effective: own ?? series ?? SYSTEM_CREDITS_SECONDS,
      inherited: own !== null ? null : series !== null ? 'series' : 'system',
    })
  }
  return lines
}

/** "1:30", "1:30, comme la série", "0:45, par défaut" */
export function creditsValueText(line: CreditsLine): string {
  const value = formatCreditsDuration(line.effective)
  if (line.inherited === 'series') return `${value}, comme la série`
  if (line.inherited === 'system') return `${value}, par défaut`
  return value
}

/** Accessible name of the duration field of a line */
export function creditsFieldLabel(line: Pick<CreditsLine, 'season'>): string {
  return line.season === null ? 'Durée du générique pour toute la série' : `Durée du générique pour la saison ${line.season}`
}

/** Question of the confirmation before a setting is removed */
export function creditsRemoveQuestion(line: Pick<CreditsLine, 'season'>, seriesSeconds: number | null): string {
  if (line.season === null) {
    return `Retirer la durée de toute la série ? Les saisons sans réglage reprendront ${countLabel(SYSTEM_CREDITS_SECONDS, 'seconde', 'secondes')}.`
  }
  const next = seriesSeconds === null
    ? `${countLabel(SYSTEM_CREDITS_SECONDS, 'seconde', 'secondes')}, la durée par défaut`
    : `celle de la série (${formatCreditsDuration(seriesSeconds)})`
  return `Retirer la durée de la saison ${line.season} ? Elle reprendra ${next}.`
}

/** "Dark, saison 2 : 1:30" */
export function creditsSavedMessage(showName: string, line: Pick<CreditsLine, 'season'>, seconds: number): string {
  const where = line.season === null ? 'toute la série' : `saison ${line.season}`
  return `${showName}, ${where} : ${formatCreditsDuration(seconds)}`
}

// ─── Requests (same bodies and parameters as the former sub-tab) ────────────

/** Address of the reading of one series' settings */
export function creditsReadUrl(showName: string): string {
  return `${CREDITS_SETTINGS_URL}?${new URLSearchParams({ show_name: showName }).toString()}`
}

/** Body of the POST that sets a duration */
export function creditsSaveBody(showName: string, season: number | null, seconds: number) {
  return { show_name: showName, season_number: season, credits_duration: seconds, timing_source: 'manual' as const }
}

/** Address of the DELETE that removes a duration */
export function creditsDeleteUrl(showName: string, season: number | null): string {
  const params = new URLSearchParams({ show_name: showName })
  if (season !== null) params.append('season_number', String(season))
  return `${CREDITS_SETTINGS_URL}?${params.toString()}`
}

/** Settings after a save: the line saved replaces the one of the same season */
export function withSetting(settings: CreditsSetting[], saved: CreditsSetting): CreditsSetting[] {
  const others = settings.filter((setting) => setting.season_number !== saved.season_number)
  return [...others, saved]
}

/** Settings after a removal */
export function withoutSetting(settings: CreditsSetting[], season: number | null): CreditsSetting[] {
  return settings.filter((setting) => setting.season_number !== season)
}
