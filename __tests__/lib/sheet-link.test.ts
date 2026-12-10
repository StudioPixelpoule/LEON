/**
 * Addresses that open a sheet: /films?fiche=<id> and /series?fiche=<id> (COURRIELS-2a).
 */

import { describe, it, expect } from 'vitest'
import { isSheetId, requestedSheetId, sheetPath, withoutSheetParam } from '@/lib/sheet-link'

const ID = '62590bf6-4da0-4416-89f0-0ff2eb7bc11e'

describe('sheet addresses', () => {
  it('names the page of the title', () => {
    expect(sheetPath('film', ID)).toBe(`/films?fiche=${ID}`)
    expect(sheetPath('series', ID)).toBe(`/series?fiche=${ID}`)
    expect(sheetPath('film', 'a&b')).toBe('/films?fiche=a%26b')
  })

  it('reads the sheet an address asks for', () => {
    expect(requestedSheetId('')).toBeUndefined()
    expect(requestedSheetId('?tri=titre')).toBeUndefined()
    expect(requestedSheetId(`?fiche=${ID}`)).toBe(ID)
    expect(requestedSheetId(`?fiche=%20${ID}%20`)).toBe(ID)
  })

  it('reads an id that cannot exist as null, not as no sheet', () => {
    expect(requestedSheetId('?fiche=')).toBeNull()
    expect(requestedSheetId('?fiche=<script>')).toBeNull()
    expect(requestedSheetId(`?fiche=${'a'.repeat(65)}`)).toBeNull()
    expect(isSheetId('../admin')).toBe(false)
  })

  it('takes the parameter out and keeps the rest of the address', () => {
    expect(withoutSheetParam(`https://leon.direct/films?fiche=${ID}`)).toBe('/films')
    expect(withoutSheetParam(`https://leon.direct/series?a=1&fiche=${ID}&b=2#haut`)).toBe('/series?a=1&b=2#haut')
    expect(withoutSheetParam('https://leon.direct/films')).toBe('/films')
  })
})
