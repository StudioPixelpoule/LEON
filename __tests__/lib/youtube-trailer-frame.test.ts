import { describe, it, expect } from 'vitest'
import { trailerFrameSize, TRAILER_CROP_MIN_PX } from '@/lib/youtube'

/** The visible area sits in the middle of the frame: what is cut on each side */
function crops(width: number, height: number) {
  const frame = trailerFrameSize(width, height)
  return {
    frame,
    top: (frame.height - height) / 2,
    side: (frame.width - width) / 2,
  }
}

describe('trailerFrameSize', () => {
  const areas: Array<[string, number, number]> = [
    ['home hero, 1440 wide', 1440, 810],
    ['home hero, phone', 390, 700],
    ['sheet, 1440 wide', 1000, 560],
    ['sheet, phone', 390, 260],
    ['television', 1920, 1080],
    ['very wide band', 1920, 500],
  ]

  it.each(areas)('keeps the 16/9 shape (%s)', (_name, width, height) => {
    const { frame } = crops(width, height)
    expect(frame.width / frame.height).toBeCloseTo(16 / 9, 2)
  })

  it.each(areas)('covers the whole area, no black band (%s)', (_name, width, height) => {
    const { top, side } = crops(width, height)
    expect(top).toBeGreaterThanOrEqual(0)
    expect(side).toBeGreaterThanOrEqual(0)
  })

  it.each(areas)("pushes YouTube's top and bottom bands out of sight (%s)", (_name, width, height) => {
    const { top } = crops(width, height)
    expect(top).toBeGreaterThanOrEqual(TRAILER_CROP_MIN_PX)
  })

  it('crops more on a big player, where YouTube draws bigger', () => {
    expect(crops(1920, 1080).top).toBeGreaterThan(TRAILER_CROP_MIN_PX)
  })
})
