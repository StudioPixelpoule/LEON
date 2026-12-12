/**
 * Limits of /api/stream-audio (lib/audio-remux.ts): one copy in progress per
 * member, a ceiling for the whole of LEON, the same copy made once, and the
 * cleanup of the stored copies.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import {
  AudioRemuxRegistry,
  MAX_ACTIVE_REMUXES,
  RemuxCancelledError,
  pruneAudioRemuxCopies,
} from '@/lib/audio-remux'

/** A copy that runs until the test ends it, or until it is stopped. */
function controllableCopy() {
  let finish!: () => void
  let fail!: (error: Error) => void
  let receivedSignal: AbortSignal | null = null
  let starts = 0
  const start = (signal: AbortSignal) => {
    starts++
    receivedSignal = signal
    return new Promise<void>((resolve, reject) => {
      finish = resolve
      fail = reject
      signal.addEventListener('abort', () => reject(new RemuxCancelledError()), { once: true })
    })
  }
  return {
    start,
    finish: () => finish(),
    fail: (error: Error) => fail(error),
    get signal() { return receivedSignal },
    get starts() { return starts },
  }
}

describe('AudioRemuxRegistry', () => {
  it('caps the copies in progress for the whole of LEON at two', async () => {
    expect(MAX_ACTIVE_REMUXES).toBe(2)
    const registry = new AudioRemuxRegistry()
    const a = controllableCopy()
    const b = controllableCopy()
    const c = controllableCopy()

    expect(registry.request('alice', 'film-a-audio1.mp4', a.start).kind).toBe('started')
    expect(registry.request('bob', 'film-b-audio1.mp4', b.start).kind).toBe('started')
    expect(registry.request('carol', 'film-c-audio1.mp4', c.start).kind).toBe('busy')
    expect(c.starts).toBe(0)
    expect(registry.activeCount).toBe(2)

    // A copy ends: the slot is free again
    a.finish()
    await Promise.resolve()
    await Promise.resolve()
    expect(registry.activeCount).toBe(1)
    expect(registry.request('carol', 'film-c-audio1.mp4', c.start).kind).toBe('started')
  })

  it('frees the slot of a copy that fails', async () => {
    const registry = new AudioRemuxRegistry(1)
    const a = controllableCopy()
    const ticket = registry.request('alice', 'a.mp4', a.start)
    a.fail(new Error('FFmpeg'))
    await expect(ticket.kind === 'started' ? ticket.done : null).rejects.toThrow('FFmpeg')
    expect(registry.activeCount).toBe(0)
    expect(registry.request('bob', 'b.mp4', controllableCopy().start).kind).toBe('started')
  })

  it('keeps one copy in progress per member: a new track stops the earlier copy', async () => {
    const registry = new AudioRemuxRegistry()
    const first = controllableCopy()
    const second = controllableCopy()

    const firstTicket = registry.request('alice', 'film-audio1.mp4', first.start)
    const secondTicket = registry.request('alice', 'film-audio2.mp4', second.start)

    expect(secondTicket.kind).toBe('started')
    expect(first.signal?.aborted).toBe(true)
    await expect(firstTicket.kind === 'started' ? firstTicket.done : null).rejects.toBeInstanceOf(RemuxCancelledError)
    expect(registry.activeCount).toBe(1)
    expect(registry.isActive('film-audio1.mp4')).toBe(false)
    expect(registry.isActive('film-audio2.mp4')).toBe(true)
  })

  it('never lets one member hold two slots, even at the ceiling', () => {
    const registry = new AudioRemuxRegistry(1)
    registry.request('alice', 'one.mp4', controllableCopy().start)
    // Alice moves on: her own copy is stopped, so her new one takes the slot
    expect(registry.request('alice', 'two.mp4', controllableCopy().start).kind).toBe('started')
    expect(registry.activeCount).toBe(1)
  })

  it('makes the same copy once: a second request waits for the first', async () => {
    const registry = new AudioRemuxRegistry()
    const copy = controllableCopy()
    const other = controllableCopy()

    const first = registry.request('alice', 'film-audio1.mp4', copy.start)
    const again = registry.request('alice', 'film-audio1.mp4', other.start)
    const bob = registry.request('bob', 'film-audio1.mp4', other.start)

    expect(first.kind).toBe('started')
    expect(again.kind).toBe('joined')
    expect(bob.kind).toBe('joined')
    expect(other.starts).toBe(0)
    expect(registry.activeCount).toBe(1)

    copy.finish()
    await expect(bob.kind === 'joined' ? bob.done : null).resolves.toBeUndefined()
  })

  it('does not stop a copy another member still waits for', () => {
    const registry = new AudioRemuxRegistry()
    const shared = controllableCopy()

    registry.request('alice', 'film-audio1.mp4', shared.start)
    registry.request('bob', 'film-audio1.mp4', shared.start)
    registry.request('alice', 'film-audio2.mp4', controllableCopy().start)

    expect(shared.signal?.aborted).toBe(false)
    expect(registry.isActive('film-audio1.mp4')).toBe(true)
  })
})

describe('pruneAudioRemuxCopies', () => {
  const HOUR = 60 * 60 * 1000
  let dir: string
  const now = Date.now()

  function copy(name: string, ageMs: number): void {
    const file = path.join(dir, name)
    writeFileSync(file, 'copy')
    const at = (now - ageMs) / 1000
    utimesSync(file, at, at)
  }

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'leon-audio-remux-test-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('removes the copies unused for more than 24 hours', async () => {
    copy('old.mp4', 25 * HOUR)
    copy('recent.mp4', 2 * HOUR)

    const removed = await pruneAudioRemuxCopies({ dir, inUse: () => false, now })

    expect(removed).toEqual(['old.mp4'])
    expect(readdirSync(dir)).toEqual(['recent.mp4'])
  })

  it('counts a copy served lately as recent, whatever its file date', async () => {
    copy('watched.mp4', 30 * HOUR)

    const removed = await pruneAudioRemuxCopies({
      dir,
      inUse: () => false,
      lastUsed: name => (name === 'watched.mp4' ? now - HOUR : undefined),
      now,
    })

    expect(removed).toEqual([])
  })

  it('keeps six copies at most, the most recently used first, never one used lately', async () => {
    for (let i = 1; i <= 9; i++) copy(`copy-${i}.mp4`, i * HOUR)
    copy('copy-0.mp4', 10 * 60 * 1000) // used 10 minutes ago

    const removed = await pruneAudioRemuxCopies({ dir, inUse: () => false, now })

    expect(removed.sort()).toEqual(['copy-6.mp4', 'copy-7.mp4', 'copy-8.mp4', 'copy-9.mp4'])
    expect(readdirSync(dir)).toHaveLength(6)
  })

  it('removes the half-written copies left by a crash, never one being written', async () => {
    copy('film-audio1.mp4.ab12cd34.part', 0)
    copy('film-audio2.mp4.ef56ab78.part', 0)

    const removed = await pruneAudioRemuxCopies({
      dir,
      inUse: name => name === 'film-audio2.mp4.ef56ab78.part',
      now,
    })

    expect(removed).toEqual(['film-audio1.mp4.ab12cd34.part'])
  })

  it('never removes a copy in progress, even an old one', async () => {
    copy('busy.mp4', 30 * HOUR)

    const removed = await pruneAudioRemuxCopies({ dir, inUse: name => name === 'busy.mp4', now })

    expect(removed).toEqual([])
  })

  it('does nothing when the folder does not exist yet', async () => {
    const removed = await pruneAudioRemuxCopies({ dir: path.join(dir, 'missing'), inUse: () => false, now })
    expect(removed).toEqual([])
  })
})
