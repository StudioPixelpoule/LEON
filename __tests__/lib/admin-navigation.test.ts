import { describe, it, expect } from 'vitest'
import {
  ADMIN_SECTIONS,
  adminHref,
  adminLocationForView,
  adminViewFor,
  resolveAdminLocation,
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

  it('places the temporary sub-tabs in order', () => {
    const tabs = Object.fromEntries(
      ADMIN_SECTIONS.map((section) => [section.slug, section.tabs.map((tab) => tab.label)])
    )
    expect(tabs).toEqual({
      'tableau-de-bord': [],
      mediatheque: ['Bibliothèque', 'Affiches', 'Génériques', 'Demandes', 'Scanner'],
      transcodage: [],
      personnes: ['Utilisateurs', 'Activité'],
    })
  })

  it('no longer reaches the statistics view', () => {
    const views = ADMIN_SECTIONS.flatMap((section) => [section.view, ...section.tabs.map((tab) => tab.view)])
    expect(views).not.toContain('stats')
  })

  it('reaches every other view exactly once', () => {
    const views = ADMIN_SECTIONS.flatMap((section) => [section.view, ...section.tabs.map((tab) => tab.view)])
      .filter((view): view is AdminView => view !== null)
      .sort()
    expect(views).toEqual(
      ['activity', 'credits', 'dashboard', 'library', 'posters', 'requests', 'scan', 'transcode', 'users'].sort()
    )
  })
})

describe('admin navigation: address to view', () => {
  it.each([
    ['', 'dashboard'],
    ['vue=tableau-de-bord', 'dashboard'],
    ['vue=mediatheque&onglet=bibliotheque', 'library'],
    ['vue=mediatheque&onglet=affiches', 'posters'],
    ['vue=mediatheque&onglet=generiques', 'credits'],
    ['vue=mediatheque&onglet=demandes', 'requests'],
    ['vue=mediatheque&onglet=scanner', 'scan'],
    ['vue=transcodage', 'transcode'],
    ['vue=personnes&onglet=utilisateurs', 'users'],
    ['vue=personnes&onglet=activite', 'activity'],
  ])('?%s shows %s', (query, view) => {
    expect(viewAt(query)).toBe(view)
  })

  it('opens the first sub-tab when the entry has sub-tabs and no onglet is given', () => {
    expect(viewAt('vue=mediatheque')).toBe('library')
    expect(viewAt('vue=personnes')).toBe('users')
    expect(resolve('vue=mediatheque').canonical).toBe(false)
  })

  it.each([
    'vue=inconnue',
    'vue=statistiques',
    'vue=MEDIATHEQUE&onglet=affiches',
    'vue=',
    'vue=mediatheque&onglet=inconnu',
    'vue=mediatheque&onglet=',
    'vue=mediatheque&onglet=utilisateurs',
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
    expect(resolve('vue=mediatheque&onglet=affiches').canonical).toBe(true)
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
    expect(adminHref(sectionLocation(mediatheque))).toBe('/admin?vue=mediatheque&onglet=bibliotheque')
    expect(adminHref({ section: mediatheque, tab: mediatheque.tabs[1] })).toBe('/admin?vue=mediatheque&onglet=affiches')
    expect(adminHref(sectionLocation(transcodage))).toBe('/admin?vue=transcodage')
    expect(adminHref(sectionLocation(personnes))).toBe('/admin?vue=personnes&onglet=utilisateurs')
  })
})

describe('admin navigation: in-view links', () => {
  it('sends the dashboard quick actions to the entry holding the view', () => {
    expect(adminHref(adminLocationForView('posters'))).toBe('/admin?vue=mediatheque&onglet=affiches')
    expect(adminHref(adminLocationForView('activity'))).toBe('/admin?vue=personnes&onglet=activite')
    expect(adminHref(adminLocationForView('transcode'))).toBe('/admin?vue=transcodage')
    expect(adminHref(adminLocationForView('dashboard'))).toBe('/admin')
  })

  it('sends the removed statistics view to the dashboard', () => {
    expect(adminHref(adminLocationForView('stats'))).toBe('/admin')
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
