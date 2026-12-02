/**
 * E2E: playback positions are strictly personal.
 *
 * Two accounts (plain user and admin) save a different position on the same
 * media. Each one reads back their own, and neither can read or change the
 * other's by passing a userId. Every row created here is deleted at the end;
 * no row is ever written without a user.
 */

import { test, expect, type APIRequestContext } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const MEDIA_ID = process.env.TEST_MEDIA_ID || ''

const DURATION = 7200
const USER_POSITION = 120
const ADMIN_POSITION = 900

interface PositionAnswer {
  currentTime: number | null
  duration?: number | null
  userId?: string
}

interface InProgressItem {
  id: string
  position: number
}

function save(context: APIRequestContext, data: Record<string, unknown>) {
  return context.post(`${BASE_URL}/api/playback-position`, {
    data: { mediaId: MEDIA_ID, duration: DURATION, media_type: 'movie', ...data },
    failOnStatusCode: false,
  })
}

async function read(context: APIRequestContext, extraQuery = ''): Promise<PositionAnswer> {
  const response = await context.get(`${BASE_URL}/api/playback-position?mediaId=${MEDIA_ID}${extraQuery}`)
  expect(response.status()).toBe(200)
  return response.json()
}

function remove(context: APIRequestContext, extraQuery = '') {
  return context.delete(`${BASE_URL}/api/playback-position?mediaId=${MEDIA_ID}${extraQuery}`, {
    failOnStatusCode: false,
  })
}

async function inProgress(context: APIRequestContext, extraQuery = ''): Promise<InProgressItem[]> {
  const response = await context.get(`${BASE_URL}/api/media/in-progress${extraQuery}`)
  expect(response.status()).toBe(200)
  const body: { media: InProgressItem[] } = await response.json()
  return body.media.filter((item) => item.id === MEDIA_ID)
}

test.describe('API Playback Position', () => {
  // The tests share the same two rows: they must not run in parallel
  test.describe.configure({ mode: 'serial' })
  test.skip(!MEDIA_ID, 'TEST_MEDIA_ID is not set')

  let user: APIRequestContext
  let admin: APIRequestContext
  let anonymous: APIRequestContext
  let userId = ''
  let adminId = ''

  test.beforeAll(async ({ playwright }) => {
    user = await playwright.request.newContext({ storageState: USER_STATE })
    admin = await playwright.request.newContext({ storageState: ADMIN_STATE })
    anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } })
  })

  test.afterAll(async () => {
    // Clean up every row created by this file
    await remove(user)
    await remove(admin)
    await Promise.all([user.dispose(), admin.dispose(), anonymous.dispose()])
  })

  test('each account saves and reads back its own position', async () => {
    expect((await save(user, { currentTime: USER_POSITION })).status()).toBe(200)
    expect((await save(admin, { currentTime: ADMIN_POSITION })).status()).toBe(200)

    const userAnswer = await read(user)
    const adminAnswer = await read(admin)
    expect(userAnswer.currentTime).toBe(USER_POSITION)
    expect(adminAnswer.currentTime).toBe(ADMIN_POSITION)

    userId = userAnswer.userId ?? ''
    adminId = adminAnswer.userId ?? ''
    expect(userId).not.toBe('')
    expect(adminId).not.toBe('')
    expect(userId).not.toBe(adminId)
  })

  test('a userId in the query string does not give access to another position', async () => {
    expect((await read(user, `&userId=${adminId}`)).currentTime).toBe(USER_POSITION)
    expect((await read(admin, `&userId=${userId}`)).currentTime).toBe(ADMIN_POSITION)
  })

  test('batch returns only the own position, whatever userId is passed', async () => {
    const response = await user.get(`${BASE_URL}/api/playback-position/batch?mediaIds=${MEDIA_ID}&userId=${adminId}`)
    expect(response.status()).toBe(200)
    const body: { positions: Record<string, { currentTime: number }> } = await response.json()
    expect(body.positions[MEDIA_ID]?.currentTime).toBe(USER_POSITION)
  })

  test('a userId in the body does not overwrite another position', async () => {
    expect((await save(user, { currentTime: 300, userId: adminId })).status()).toBe(200)

    expect((await read(admin)).currentTime).toBe(ADMIN_POSITION)
    expect((await read(user)).currentTime).toBe(300)

    // Same through the sendBeacon route
    const beacon = await user.post(`${BASE_URL}/api/playback-position/beacon`, {
      data: { mediaId: MEDIA_ID, position: USER_POSITION, duration: DURATION, media_type: 'movie', userId: adminId },
    })
    expect(beacon.status()).toBe(204)
    expect((await read(admin)).currentTime).toBe(ADMIN_POSITION)
    expect((await read(user)).currentTime).toBe(USER_POSITION)
  })

  test('in-progress lists only the own titles', async () => {
    // The media appears only if it is transcoded; when it does, it carries the caller's position
    for (const item of await inProgress(user, `?userId=${adminId}`)) {
      expect(item.position).toBe(USER_POSITION)
    }
    for (const item of await inProgress(admin, `?userId=${userId}`)) {
      expect(item.position).toBe(ADMIN_POSITION)
    }
  })

  test('a userId in the query string does not delete another position', async () => {
    const response = await user.delete(`${BASE_URL}/api/playback-position?mediaId=${MEDIA_ID}&userId=${adminId}`)
    expect(response.status()).toBe(200)
    expect((await response.json()).deleted).toBe(1)

    // The caller's own position is gone, the other one is intact
    expect((await read(user)).currentTime).toBeNull()
    expect((await read(admin)).currentTime).toBe(ADMIN_POSITION)

    // And the title left the caller's in-progress list, even when asking for the other user's
    expect(await inProgress(user, `?userId=${adminId}`)).toHaveLength(0)
  })

  test('DELETE without userId removes the own position', async () => {
    const response = await remove(admin)
    expect(response.status()).toBe(200)
    expect((await response.json()).deleted).toBe(1)
    expect((await read(admin)).currentTime).toBeNull()
  })

  test('nothing is written without a session', async () => {
    expect((await save(anonymous, { currentTime: USER_POSITION })).status()).toBe(401)
    const beacon = await anonymous.post(`${BASE_URL}/api/playback-position/beacon`, {
      data: { mediaId: MEDIA_ID, position: USER_POSITION, duration: DURATION },
      failOnStatusCode: false,
    })
    expect(beacon.status()).toBe(401)
  })
})
