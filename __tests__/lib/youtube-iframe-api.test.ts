// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Loader = typeof import('@/lib/youtube-iframe-api')

const SRC = 'https://www.youtube.com/iframe_api'

function apiScripts(): HTMLScriptElement[] {
  return Array.from(document.querySelectorAll<HTMLScriptElement>(`script[src="${SRC}"]`))
}

/** What YouTube does once its API has loaded */
function apiArrives() {
  vi.stubGlobal('YT', { Player: class {} })
  window.onYouTubeIframeAPIReady?.()
}

/** True if the promise has settled by now */
async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false
  promise.then(() => { done = true }, () => { done = true })
  await Promise.resolve()
  await Promise.resolve()
  return done
}

describe('loadYouTubeIframeApi', () => {
  let loader: Loader

  beforeEach(async () => {
    // A fresh module each time: the load in progress is module state
    vi.resetModules()
    loader = await import('@/lib/youtube-iframe-api')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete window.onYouTubeIframeAPIReady
    document.querySelectorAll('script').forEach((script) => script.remove())
  })

  it('tells every player that waits, from a single script', async () => {
    const hero = loader.loadYouTubeIframeApi()
    const sheet = loader.loadYouTubeIframeApi()
    expect(apiScripts()).toHaveLength(1)
    expect(await settled(hero)).toBe(false)

    apiArrives()

    await expect(hero).resolves.toBeUndefined()
    await expect(sheet).resolves.toBeUndefined()
  })

  it('keeps a ready callback already set by something else, and calls it once', async () => {
    const previous = vi.fn()
    window.onYouTubeIframeAPIReady = previous

    const load = loader.loadYouTubeIframeApi()
    apiArrives()

    await expect(load).resolves.toBeUndefined()
    expect(previous).toHaveBeenCalledTimes(1)
  })

  it('still tells the players when the earlier callback throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    window.onYouTubeIframeAPIReady = () => { throw new Error('boom') }

    const load = loader.loadYouTubeIframeApi()
    apiArrives()

    await expect(load).resolves.toBeUndefined()
  })

  it('resolves at once, without a script, when the API is already there', async () => {
    vi.stubGlobal('YT', { Player: class {} })
    const callback = vi.fn()
    window.onYouTubeIframeAPIReady = callback

    const load = loader.loadYouTubeIframeApi()

    expect(await settled(load)).toBe(true)
    expect(apiScripts()).toHaveLength(0)
    expect(window.onYouTubeIframeAPIReady).toBe(callback)
  })

  it('does not add the script again when the page already has it', async () => {
    const existing = document.createElement('script')
    existing.src = SRC
    document.head.appendChild(existing)

    const load = loader.loadYouTubeIframeApi()
    expect(apiScripts()).toHaveLength(1)

    apiArrives()
    await expect(load).resolves.toBeUndefined()
  })

  it('does not add the script while the API is on its way (YT without Player)', async () => {
    vi.stubGlobal('YT', { loading: 1 })

    const load = loader.loadYouTubeIframeApi()
    expect(apiScripts()).toHaveLength(0)

    apiArrives()
    await expect(load).resolves.toBeUndefined()
  })

  it('gives up when the API loads only half, then a later trailer tries again', async () => {
    vi.useFakeTimers()
    try {
      // The script arrived (YT is there) but YouTube never calls back
      vi.stubGlobal('YT', { loading: 1 })
      const hero = loader.loadYouTubeIframeApi()
      const sheet = loader.loadYouTubeIframeApi()

      await vi.advanceTimersByTimeAsync(loader.YOUTUBE_IFRAME_API_TIMEOUT_MS - 1)
      expect(await settled(hero)).toBe(false)

      await vi.advanceTimersByTimeAsync(1)
      await expect(hero).rejects.toThrow('[TRAILER]')
      await expect(sheet).rejects.toThrow('[TRAILER]')

      // Not the same dead wait: a new load, which succeeds once YouTube answers
      const retry = loader.loadYouTubeIframeApi()
      expect(retry).not.toBe(hero)
      apiArrives()
      await expect(retry).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not give up once the API is ready', async () => {
    vi.useFakeTimers()
    try {
      const load = loader.loadYouTubeIframeApi()
      apiArrives()
      await vi.advanceTimersByTimeAsync(loader.YOUTUBE_IFRAME_API_TIMEOUT_MS * 2)
      await expect(load).resolves.toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects when the script cannot load, then tries again with a new one', async () => {
    const first = loader.loadYouTubeIframeApi()
    const second = loader.loadYouTubeIframeApi()
    apiScripts()[0].dispatchEvent(new Event('error'))

    await expect(first).rejects.toThrow('[TRAILER]')
    await expect(second).rejects.toThrow('[TRAILER]')
    expect(apiScripts()).toHaveLength(0)

    const retry = loader.loadYouTubeIframeApi()
    expect(apiScripts()).toHaveLength(1)
    apiArrives()
    await expect(retry).resolves.toBeUndefined()
  })
})
