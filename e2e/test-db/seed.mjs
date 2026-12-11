#!/usr/bin/env node
/**
 * Fills the test database LEON-test with a test catalogue and the two test
 * accounts used by the end-to-end tests. See e2e/test-db/README.md.
 *
 *   node e2e/test-db/seed.mjs
 *
 * - Reads PRODUCTION, read only: a few catalogue rows (media, series, seasons,
 *   episodes, series_credits_settings), copied with the same ids: the film of
 *   TEST_MEDIA_ID and 54 other films of varied genres (more than 50 in all: the
 *   admin library shows 50 films, then « Afficher plus »), the series of
 *   TEST_SERIES_ID and two other complete series, with all their episodes.
 *   Never any account, profile, favorite, playback position, history, request
 *   or email.
 * - Writes LEON-TEST only: refuses to run if the target is not LEON-test, or is
 *   the production database.
 * - Can run again: rows are upserted by id, catalogue rows outside the
 *   selection are removed from LEON-test, existing accounts are updated.
 *
 * Values come from the environment first, then from the files at the root of
 * the repository: .env (production, read), .env.test (test accounts and ids),
 * .env.test-db.local (LEON-test). No value is ever printed.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(path.join(ROOT, 'package.json'))
const { createClient } = require('@supabase/supabase-js')

/** Project reference of LEON-test: the only database this script writes to. */
const LEON_TEST_REF = 'fhevztwtgpwyivjmfoih'

/** Films besides TEST_MEDIA_ID: 55 in all, so the admin library has a second slice of 50. */
const OTHER_FILMS = 54
/** Every genre picked for the catalogue gets at least this many films (a row needs 3). */
const FILMS_PER_GENRE = 4
/** Genres the catalogue covers, the most common in production first. */
const GENRES_COVERED = 8

// ───────────────────────── settings ─────────────────────────

function readEnvFile(name) {
  const file = path.join(ROOT, name)
  if (!fs.existsSync(file)) return {}
  const values = {}
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (!match) continue
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return values
}

const files = {
  ...readEnvFile('.env'),
  ...readEnvFile('.env.test'),
  ...readEnvFile('.env.test-db.local'),
}

function setting(name) {
  const value = process.env[name] || files[name]
  if (!value) fail(`${name} is missing (environment, .env, .env.test or .env.test-db.local)`)
  return value
}

function fail(message) {
  console.error(`[SEED] ${message}`)
  process.exit(1)
}

const productionUrl = setting('NEXT_PUBLIC_SUPABASE_URL')
const productionKey = setting('SUPABASE_SERVICE_ROLE_KEY')
const testUrl = setting('TEST_DB_SUPABASE_URL')
const testKey = setting('TEST_DB_SUPABASE_SERVICE_ROLE_KEY')
const testMediaId = setting('TEST_MEDIA_ID')
const testSeriesId = setting('TEST_SERIES_ID')
const accounts = [
  { email: setting('TEST_USER_EMAIL'), password: setting('TEST_USER_PASSWORD') },
  { email: setting('TEST_ADMIN_EMAIL'), password: setting('TEST_ADMIN_PASSWORD') },
]

// ───────────────────────── safety ─────────────────────────

const testHost = new URL(testUrl).host
const productionHost = new URL(productionUrl).host
if (testHost !== `${LEON_TEST_REF}.supabase.co`) {
  fail(`the target is not LEON-test (${LEON_TEST_REF}): nothing written`)
}
if (testHost === productionHost) {
  fail('the target is the production database: nothing written')
}

const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } }
const test = createClient(testUrl, testKey, clientOptions)

/**
 * Production, read only: the only thing this script can do with it is a
 * select. No insert, update, upsert, delete, RPC nor auth call exists here.
 */
const production = (() => {
  const client = createClient(productionUrl, productionKey, clientOptions)
  return { select: (table, columns = '*') => client.from(table).select(columns) }
})()

// ───────────────────────── helpers ─────────────────────────

async function rows(query, what) {
  const { data, error } = await query
  if (error) fail(`${what}: ${error.message}`)
  return data ?? []
}

/** Reads every row of a production query, 1000 at a time. */
async function allRows(makeQuery, what) {
  const result = []
  for (let from = 0; ; from += 1000) {
    const page = await rows(makeQuery().range(from, from + 999), what)
    result.push(...page)
    if (page.length < 1000) return result
  }
}

async function upsert(table, data) {
  for (let i = 0; i < data.length; i += 500) {
    const { error } = await test.from(table).upsert(data.slice(i, i + 500), { onConflict: 'id' })
    if (error) fail(`LEON-test, ${table}: ${error.message}`)
  }
}

/** Removes from LEON-test the rows of a table whose id is not kept. */
async function removeOthers(table, keptIds) {
  const existing = await allRows(() => test.from(table).select('id').order('id'), `LEON-test, ${table}`)
  const keep = new Set(keptIds)
  const extra = existing.map(row => row.id).filter(id => !keep.has(id))
  for (let i = 0; i < extra.length; i += 200) {
    const { error } = await test.from(table).delete().in('id', extra.slice(i, i + 200))
    if (error) fail(`LEON-test, ${table}: ${error.message}`)
  }
  return extra.length
}

async function count(table) {
  const { count: total, error } = await test.from(table).select('id', { count: 'exact', head: true })
  if (error) fail(`LEON-test, ${table}: ${error.message}`)
  return total
}

const isComplete = row => Boolean(row.poster_url && row.backdrop_url && row.overview)

/**
 * What the end-to-end tests read in the catalogue (e2e/tests, outside player/):
 * - films: converted, identified on TMDB (the Films page drops the others),
 *   with a poster, a backdrop and a rating shown as « 7,1/10 » (sheets.spec
 *   reads the latest film's rating), several genres with 3 films or more (one
 *   row per genre), at least one rating of 7 or more (« Mieux notés »);
 * - series: at least 3 (latest-available.spec); the most recently available one
 *   has two seasons or more, no season 0 and two episodes or more in season 1
 *   (sheets.spec, series-modal.spec, player-next-episode.spec); every episode
 *   converted with a file path.
 */
const isPlayableFilm = film =>
  film.is_transcoded === true && film.tmdb_id != null && isComplete(film) &&
  film.rating != null && Number(film.rating) > 0 && Number(film.rating) < 10

// ───────────────────────── selection (production, read) ─────────────────────────

async function selectFilms() {
  const films = await allRows(
    () => production.select('media', 'id, genres, poster_url, backdrop_url, overview, is_transcoded, tmdb_id, rating').order('id'),
    'production, media',
  )
  const testFilm = films.find(film => film.id === testMediaId)
  if (!testFilm) fail('TEST_MEDIA_ID is not in production')

  if (!isPlayableFilm(testFilm)) fail('TEST_MEDIA_ID is not a converted, identified film with images and a rating')

  // Same kind of films, in a stable order (by id)
  const candidates = films.filter(film => film.id !== testMediaId && isPlayableFilm(film))

  const frequency = new Map()
  for (const film of candidates) {
    for (const genre of film.genres ?? []) frequency.set(genre, (frequency.get(genre) ?? 0) + 1)
  }
  const genres = [...frequency.entries()]
    .filter(([, total]) => total >= FILMS_PER_GENRE)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, GENRES_COVERED)
    .map(([genre]) => genre)

  const picked = []
  const has = genre => [testFilm, ...picked].filter(film => (film.genres ?? []).includes(genre)).length
  for (const genre of genres) {
    for (const film of candidates) {
      if (picked.length >= OTHER_FILMS || has(genre) >= FILMS_PER_GENRE) break
      if (!picked.includes(film) && (film.genres ?? []).includes(genre)) picked.push(film)
    }
  }
  for (const film of candidates) {
    if (picked.length >= OTHER_FILMS) break
    if (!picked.includes(film)) picked.push(film)
  }
  if (picked.length < OTHER_FILMS) fail(`only ${picked.length} films fit in production, ${OTHER_FILMS} needed`)
  if (![testFilm, ...picked].some(film => Number(film.rating) >= 7)) {
    const rated = candidates.find(film => Number(film.rating) >= 7)
    if (!rated) fail('no film rated 7 or more in production')
    picked[picked.length - 1] = rated
  }

  return [testMediaId, ...picked.map(film => film.id)]
}

async function selectSeries() {
  const allSeries = await allRows(
    () => production.select('series', 'id, title, poster_url, backdrop_url, overview, created_at').order('id'),
    'production, series',
  )
  const episodes = await allRows(
    () => production.select('episodes', 'series_id, season_number, is_transcoded, filepath, available_at').order('id'),
    'production, episodes',
  )
  if (!allSeries.some(series => series.id === testSeriesId)) fail('TEST_SERIES_ID is not in production')

  const stats = new Map()
  for (const episode of episodes) {
    const entry = stats.get(episode.series_id) ??
      { episodes: 0, seasons: new Set(), firstSeason: 0, ready: true, latest: null }
    entry.episodes += 1
    entry.seasons.add(episode.season_number)
    if (episode.season_number === 1) entry.firstSeason += 1
    entry.ready &&= episode.is_transcoded === true && Boolean(episode.filepath)
    if (episode.available_at && (!entry.latest || episode.available_at > entry.latest)) entry.latest = episode.available_at
    stats.set(episode.series_id, entry)
  }
  // Complete series only: images, summary, every episode converted with its file
  const complete = allSeries
    .filter(series => series.id !== testSeriesId && isComplete(series))
    .map(series => ({ series, stats: stats.get(series.id) }))
    .filter(({ stats: entry }) => entry && entry.ready)
    .map(item => ({ ...item, latest: item.stats.latest ?? item.series.created_at ?? '' }))

  // Second series: the most recently available one with two seasons or more,
  // no season 0 and two episodes or more in season 1; it comes first in
  // « Récemment ajoutées », where the tests start
  const second = complete
    .filter(({ stats: entry }) => entry.seasons.size >= 2 && !entry.seasons.has(0) && entry.firstSeason >= 2)
    .sort((a, b) => b.latest.localeCompare(a.latest) || a.series.id.localeCompare(b.series.id))[0]
  if (!second) fail('no complete series with two seasons in production')

  // Third series (one test needs three): the smallest complete one, available earlier
  const third = complete
    .filter(item => item.series.id !== second.series.id && item.latest < second.latest)
    .sort((a, b) => a.stats.episodes - b.stats.episodes || a.series.id.localeCompare(b.series.id))[0]
  if (!third) fail('no third complete series in production')

  const testLatest = stats.get(testSeriesId)?.latest ?? ''
  if (testLatest > second.latest) fail('TEST_SERIES_ID is more recent than the two-season series: the tests would start on it')

  return [testSeriesId, second.series.id, third.series.id]
}

// ───────────────────────── copy ─────────────────────────

async function copyCatalogue() {
  const filmIds = await selectFilms()
  const seriesIds = await selectSeries()

  const media = await rows(production.select('media').in('id', filmIds), 'production, media')
  const series = await rows(production.select('series').in('id', seriesIds), 'production, series')
  const seasons = await allRows(() => production.select('seasons').in('series_id', seriesIds).order('id'), 'production, seasons')
  const episodes = await allRows(() => production.select('episodes').in('series_id', seriesIds).order('id'), 'production, episodes')
  const titles = series.map(row => row.title)
  const creditsSettings = await rows(production.select('series_credits_settings').in('show_name', titles), 'production, series_credits_settings')

  if (media.length !== filmIds.length) fail('some selected films could not be read')

  // Series first: seasons and episodes point to them
  await upsert('series', series)
  await upsert('seasons', seasons)
  await upsert('episodes', episodes)
  await upsert('media', media)
  await upsert('series_credits_settings', creditsSettings)

  // Same catalogue on every run: rows left by an earlier selection or by a test go
  // (series first: their seasons and episodes follow them)
  const removed =
    (await removeOthers('series', seriesIds)) +
    (await removeOthers('seasons', seasons.map(row => row.id))) +
    (await removeOthers('episodes', episodes.map(row => row.id))) +
    (await removeOthers('media', filmIds)) +
    (await removeOthers('series_credits_settings', creditsSettings.map(row => row.id)))

  return { titles, removed }
}

// ───────────────────────── accounts ─────────────────────────

async function findUser(email) {
  for (let page = 1; ; page += 1) {
    const { data, error } = await test.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) fail(`LEON-test, accounts: ${error.message}`)
    const found = data.users.find(user => user.email?.toLowerCase() === email.toLowerCase())
    if (found || data.users.length < 1000) return found ?? null
  }
}

async function ensureAccount({ email, password }) {
  const existing = await findUser(email)
  if (existing) {
    const { error } = await test.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
    if (error) fail(`LEON-test, account ${email}: ${error.message}`)
    return 'updated'
  }
  const { error } = await test.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) fail(`LEON-test, account ${email}: ${error.message}`)
  return 'created'
}

// ───────────────────────── run ─────────────────────────

console.log(`[SEED] Target: LEON-test (${LEON_TEST_REF}). Production is only read.`)

const { titles, removed } = await copyCatalogue()
const accountResults = []
for (const account of accounts) accountResults.push(`${account.email} ${await ensureAccount(account)}`)

const { data: userList, error: usersError } = await test.auth.admin.listUsers({ page: 1, perPage: 1000 })
if (usersError) fail(`LEON-test, accounts: ${usersError.message}`)

console.log(`[SEED] Series: ${titles.join(', ')}`)
console.log(`[SEED] Accounts: ${accountResults.join('; ')}`)
console.log(`[SEED] Rows removed (outside the selection): ${removed}`)
console.log('[SEED] LEON-test now holds:')
console.log(`[SEED]   films     ${await count('media')}`)
console.log(`[SEED]   series    ${await count('series')}`)
console.log(`[SEED]   seasons   ${await count('seasons')}`)
console.log(`[SEED]   episodes  ${await count('episodes')}`)
console.log(`[SEED]   credits settings ${await count('series_credits_settings')}`)
console.log(`[SEED]   accounts  ${userList.users.length}`)
