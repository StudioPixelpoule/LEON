import { describe, it, expect } from 'vitest'
import {
  ADMIN_SECTIONS,
  adminHref,
  adminLocationForView,
  adminViewFor,
  resolveAdminLocation,
  rewrittenAddress,
  sectionLocation,
} from '@/lib/admin-navigation'
import type { AdminView } from '@/types/admin'

function resolve(query: string) {
  return resolveAdminLocation(new URLSearchParams(query))
}

function viewAt(query: string): AdminView {
  return adminViewFor(resolve(query).location)
}

describe('admin navigation: entries', () => {
  it('lists the four entries in order', () => {
    expect(ADMIN_SECTIONS.map((section) => section.label)).toEqual([
      'Tableau de bord',
      'Médiathèque',
      'Transcodage',
      'Personnes',
    ])
  })

  it('has no sub-tabs left in any entry (ADMIN-4C, ADMIN-5)', () => {
    for (const section of ADMIN_SECTIONS) expect(section.tabs).toEqual([])
  })

  it('remembers the former sub-tabs of the Médiathèque', () => {
    const mediatheque = ADMIN_SECTIONS[1]
    expect(mediatheque.view).toBe('library')
    expect(mediatheque.legacyTabs?.map((legacy) => legacy.slug)).toEqual(['bibliotheque', 'affiches', 'generiques', 'demandes', 'scanner'])
  })

  it('remembers the former sub-tabs of Personnes (ADMIN-5)', () => {
    const personnes = ADMIN_SECTIONS[3]
    expect(personnes.view).toBe('people')
    expect(personnes.legacyTabs?.map((legacy) => legacy.slug)).toEqual(['utilisateurs', 'activite'])
  })

  it('no longer reaches the statistics view', () => {
    const views = ADMIN_SECTIONS.flatMap((section) => [section.view, ...section.tabs.map((tab) => tab.view)])
    expect(views).not.toContain('stats')
  })

  it('reaches every view of the four entries exactly once', () => {
    const views = ADMIN_SECTIONS.flatMap((section) => [section.view, ...section.tabs.map((tab) => tab.view)])
      .filter((view): view is AdminView => view !== null)
      .sort()
    // posters, credits, requests and scan are now part of the Médiathèque
    // screen; users and activity of the Personnes screen
    expect(views).toEqual(['dashboard', 'library', 'people', 'transcode'].sort())
  })
})

describe('admin navigation: address to view', () => {
  it.each([
    ['', 'dashboard'],
    ['vue=tableau-de-bord', 'dashboard'],
    ['vue=mediatheque', 'library'],
    ['vue=transcodage', 'transcode'],
    ['vue=personnes', 'people'],
  ])('?%s shows %s', (query, view) => {
    expect(viewAt(query)).toBe(view)
  })

  it.each(['utilisateurs', 'activite'])(
    'sends the former address ?vue=personnes&onglet=%s to the Personnes screen',
    (slug) => {
      const resolved = resolve(`vue=personnes&onglet=${slug}`)
      expect(adminViewFor(resolved.location)).toBe('people')
      expect(resolved.location.tab).toBeNull()
      expect(resolved.canonical).toBe(false)
      expect(resolved.anchor).toBeUndefined()
      expect(adminHref(resolved.location)).toBe('/admin?vue=personnes')
    }
  )

  it.each(['bibliotheque', 'affiches', 'generiques', 'demandes', 'scanner'])(
    'sends the former address ?vue=mediatheque&onglet=%s to the Médiathèque screen',
    (slug) => {
      const resolved = resolve(`vue=mediatheque&onglet=${slug}`)
      expect(adminViewFor(resolved.location)).toBe('library')
      expect(resolved.location.section.slug).toBe('mediatheque')
      expect(resolved.location.tab).toBeNull()
      // Rewritten to the address of the entry
      expect(resolved.canonical).toBe(false)
      expect(adminHref(resolved.location)).toBe('/admin?vue=mediatheque')
      // Only the former Demandes sub-tab lands on a section of the screen
      expect(resolved.anchor).toBe(slug === 'demandes' ? 'demandes' : undefined)
    }
  )

  it.each([
    'vue=inconnue',
    'vue=statistiques',
    'vue=MEDIATHEQUE&onglet=affiches',
    'vue=',
    'vue=mediatheque&onglet=inconnu',
    'vue=mediatheque&onglet=',
    'vue=mediatheque&onglet=utilisateurs',
    'vue=mediatheque&onglet=AFFICHES',
    'vue=personnes&onglet=affiches',
    'vue=personnes&onglet=',
    'vue=personnes&onglet=UTILISATEURS',
    'vue=transcodage&onglet=affiches',
    'vue=tableau-de-bord&onglet=affiches',
    'onglet=affiches',
  ])('?%s falls back to the dashboard', (query) => {
    const { location, canonical } = resolve(query)
    expect(adminViewFor(location)).toBe('dashboard')
    expect(canonical).toBe(false)
    expect(adminHref(location)).toBe('/admin')
  })

  it('marks canonical addresses as such', () => {
    expect(resolve('').canonical).toBe(true)
    expect(resolve('vue=mediatheque').canonical).toBe(true)
    expect(resolve('vue=personnes').canonical).toBe(true)
    expect(resolve('vue=personnes&onglet=activite').canonical).toBe(false)
    expect(resolve('vue=transcodage').canonical).toBe(true)
    // The dashboard's canonical address is /admin
    expect(resolve('vue=tableau-de-bord').canonical).toBe(false)
  })
})

describe('admin navigation: location to address', () => {
  it('builds the address of every entry and sub-tab, and reads it back', () => {
    for (const section of ADMIN_SECTIONS) {
      const locations = section.tabs.length > 0
        ? section.tabs.map((tab) => ({ section, tab }))
        : [{ section, tab: null }]

      for (const location of locations) {
        const href = adminHref(location)
        const query = href.split('?')[1] ?? ''
        const resolved = resolve(query)
        expect(resolved.canonical).toBe(true)
        expect(resolved.location.section).toBe(location.section)
        expect(resolved.location.tab).toBe(location.tab)
      }
    }
  })

  it('writes the expected addresses', () => {
    const [dashboard, mediatheque, transcodage, personnes] = ADMIN_SECTIONS
    expect(adminHref(sectionLocation(dashboard))).toBe('/admin')
    expect(adminHref(sectionLocation(mediatheque))).toBe('/admin?vue=mediatheque')
    expect(adminHref(sectionLocation(transcodage))).toBe('/admin?vue=transcodage')
    expect(adminHref(sectionLocation(personnes))).toBe('/admin?vue=personnes')
  })
})

describe('admin navigation: in-view links', () => {
  it('sends the dashboard quick actions to the entry holding the view', () => {
    expect(adminHref(adminLocationForView('library'))).toBe('/admin?vue=mediatheque')
    expect(adminHref(adminLocationForView('people'))).toBe('/admin?vue=personnes')
    // The views of the former Personnes sub-tabs open the Personnes screen
    expect(adminHref(adminLocationForView('activity'))).toBe('/admin?vue=personnes')
    expect(adminHref(adminLocationForView('users'))).toBe('/admin?vue=personnes')
    expect(adminHref(adminLocationForView('transcode'))).toBe('/admin?vue=transcodage')
    expect(adminHref(adminLocationForView('dashboard'))).toBe('/admin')
  })

  it('sends the removed statistics view to the dashboard', () => {
    expect(adminHref(adminLocationForView('stats'))).toBe('/admin')
  })

  it('sends the views of the former Médiathèque sub-tabs to the Médiathèque', () => {
    for (const view of ['posters', 'credits', 'requests', 'scan'] as const) {
      expect(adminHref(adminLocationForView(view))).toBe('/admin?vue=mediatheque')
    }
  })

  it('finds a location for every view an entry shows', () => {
    for (const section of ADMIN_SECTIONS) {
      for (const tab of section.tabs) {
        expect(adminViewFor(adminLocationForView(tab.view))).toBe(tab.view)
      }
      if (section.view) expect(adminViewFor(adminLocationForView(section.view))).toBe(section.view)
    }
  })
})

describe('admin navigation: rewritten address', () => {
  it('writes the canonical address alone when there is no anchor', () => {
    expect(rewrittenAddress('/admin?vue=mediatheque', '')).toBe('/admin?vue=mediatheque')
    expect(rewrittenAddress('/admin', '#')).toBe('/admin')
  })

  it('adds the anchor of a former sub-tab', () => {
    expect(rewrittenAddress('/admin?vue=mediatheque', '', 'demandes')).toBe('/admin?vue=mediatheque#demandes')
  })

  it('keeps the anchor already in the address (a link made before the sub-tabs went)', () => {
    expect(rewrittenAddress('/admin?vue=mediatheque', '#demandes')).toBe('/admin?vue=mediatheque#demandes')
    expect(rewrittenAddress('/admin?vue=mediatheque', '#demandes', 'demandes')).toBe('/admin?vue=mediatheque#demandes')
  })

  it('reads a former address through to the address written', () => {
    const resolved = resolveAdminLocation(new URLSearchParams('vue=mediatheque&onglet=demandes'))
    expect(rewrittenAddress(adminHref(resolved.location), '', resolved.anchor)).toBe('/admin?vue=mediatheque#demandes')
    const before = resolveAdminLocation(new URLSearchParams('vue=mediatheque&onglet=bibliotheque'))
    expect(rewrittenAddress(adminHref(before.location), '#demandes', before.anchor)).toBe('/admin?vue=mediatheque#demandes')
    const posters = resolveAdminLocation(new URLSearchParams('vue=mediatheque&onglet=affiches'))
    expect(rewrittenAddress(adminHref(posters.location), '', posters.anchor)).toBe('/admin?vue=mediatheque')
  })
})
