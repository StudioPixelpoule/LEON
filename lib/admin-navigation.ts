/**
 * Admin navigation: the four entries of the admin shell, their temporary
 * sub-tabs, and the mapping between the address (/admin?vue=…&onglet=…)
 * and the view that is shown.
 *
 * Rule: any value that does not name an existing screen falls back to the
 * dashboard. Only a missing `onglet` on an entry that has sub-tabs opens
 * that entry's first sub-tab.
 *
 * The Médiathèque lost its sub-tabs (ADMIN-4C): its former addresses
 * (`onglet=bibliotheque`, `affiches`, `generiques`, `demandes`, `scanner`)
 * still open it and are rewritten to `/admin?vue=mediatheque`, the former
 * Demandes sub-tab with the anchor of the requests section (#demandes).
 *
 * Personnes lost its sub-tabs too (ADMIN-5): `onglet=utilisateurs` and
 * `onglet=activite` open the single Personnes screen.
 */

import type { AdminView } from '@/types/admin'

export const ADMIN_PATH = '/admin'
export const SECTION_PARAM = 'vue'
export const TAB_PARAM = 'onglet'

export interface AdminTabDef {
  slug: string
  label: string
  view: AdminView
}

/** A sub-tab an entry no longer has: its address still opens the entry */
export interface LegacyTabDef {
  slug: string
  /** View the sub-tab used to show (now part of the entry's screen) */
  view: AdminView
  /** Anchor of the part of the screen that took the sub-tab over, if any */
  anchor?: string
}

export interface AdminSectionDef {
  slug: string
  label: string
  /** View shown by an entry without sub-tabs (null when the entry has sub-tabs) */
  view: AdminView | null
  /** Temporary sub-tabs (empty when the entry shows a single view) */
  tabs: readonly AdminTabDef[]
  /** Former sub-tabs whose addresses are rewritten to the entry */
  legacyTabs?: readonly LegacyTabDef[]
}

/** Anchor of the film requests section of the Médiathèque (ADMIN-4B) */
export const REQUESTS_ANCHOR = 'demandes'

export const ADMIN_SECTIONS: readonly AdminSectionDef[] = [
  { slug: 'tableau-de-bord', label: 'Tableau de bord', view: 'dashboard', tabs: [] },
  {
    slug: 'mediatheque',
    label: 'Médiathèque',
    view: 'library',
    tabs: [],
    legacyTabs: [
      { slug: 'bibliotheque', view: 'library' },
      { slug: 'affiches', view: 'posters' },
      { slug: 'generiques', view: 'credits' },
      { slug: 'demandes', view: 'requests', anchor: REQUESTS_ANCHOR },
      { slug: 'scanner', view: 'scan' },
    ],
  },
  { slug: 'transcodage', label: 'Transcodage', view: 'transcode', tabs: [] },
  {
    slug: 'personnes',
    label: 'Personnes',
    view: 'people',
    tabs: [],
    legacyTabs: [
      { slug: 'utilisateurs', view: 'users' },
      { slug: 'activite', view: 'activity' },
    ],
  },
]

export interface AdminLocation {
  section: AdminSectionDef
  /** Selected sub-tab, null for an entry without sub-tabs */
  tab: AdminTabDef | null
}

export interface ResolvedAdminLocation {
  location: AdminLocation
  /** False when the address is not the canonical one for this location (and should be rewritten) */
  canonical: boolean
  /** Anchor to add when the address is rewritten (a former sub-tab taken over by a section) */
  anchor?: string
}

/** Minimal reader shared by URLSearchParams and Next's ReadonlyURLSearchParams */
interface SearchParamsReader {
  get(name: string): string | null
}

const DASHBOARD_SECTION = ADMIN_SECTIONS[0]

export const DASHBOARD_LOCATION: AdminLocation = { section: DASHBOARD_SECTION, tab: null }

function findSection(slug: string): AdminSectionDef | undefined {
  return ADMIN_SECTIONS.find((section) => section.slug === slug)
}

/** Location an entry opens on: its first sub-tab when it has some */
export function sectionLocation(section: AdminSectionDef): AdminLocation {
  return { section, tab: section.tabs[0] ?? null }
}

/** Read the address and return the location to show */
export function resolveAdminLocation(params: SearchParamsReader): ResolvedAdminLocation {
  const sectionSlug = params.get(SECTION_PARAM)
  const tabSlug = params.get(TAB_PARAM)
  const fallback: ResolvedAdminLocation = { location: DASHBOARD_LOCATION, canonical: false }

  if (sectionSlug === null) {
    return { location: DASHBOARD_LOCATION, canonical: tabSlug === null }
  }

  const section = findSection(sectionSlug)
  if (!section) return fallback

  if (section.tabs.length === 0) {
    const location: AdminLocation = { section, tab: null }
    if (tabSlug !== null) {
      // An entry without sub-tabs only knows the `onglet` values it used to have
      const legacy = section.legacyTabs?.find((candidate) => candidate.slug === tabSlug)
      if (!legacy) return fallback
      return legacy.anchor ? { location, canonical: false, anchor: legacy.anchor } : { location, canonical: false }
    }
    return { location, canonical: section !== DASHBOARD_SECTION }
  }

  if (tabSlug === null) {
    return { location: sectionLocation(section), canonical: false }
  }

  const tab = section.tabs.find((candidate) => candidate.slug === tabSlug)
  if (!tab) return fallback

  return { location: { section, tab }, canonical: true }
}

/** View to render for a location */
export function adminViewFor(location: AdminLocation): AdminView {
  if (location.tab) return location.tab.view
  return location.section.view ?? 'dashboard'
}

/**
 * Location that shows a given view (used by the in-view links, such as the
 * dashboard quick actions). A view no entry shows any more opens the dashboard.
 */
export function adminLocationForView(view: AdminView): AdminLocation {
  for (const section of ADMIN_SECTIONS) {
    if (section.view === view) return { section, tab: null }
    const tab = section.tabs.find((candidate) => candidate.view === view)
    if (tab) return { section, tab }
  }
  // A view a former sub-tab showed is now part of its entry's screen
  for (const section of ADMIN_SECTIONS) {
    if (section.legacyTabs?.some((legacy) => legacy.view === view)) return sectionLocation(section)
  }
  return DASHBOARD_LOCATION
}

/** Canonical address of a location */
export function adminHref(location: AdminLocation): string {
  if (location.section === DASHBOARD_SECTION) return ADMIN_PATH

  const params = new URLSearchParams({ [SECTION_PARAM]: location.section.slug })
  if (location.tab) params.set(TAB_PARAM, location.tab.slug)
  return `${ADMIN_PATH}?${params.toString()}`
}

/**
 * Address to write in place of a non-canonical one. The anchor already in the
 * address is kept (a link to #demandes made before ADMIN-4C); otherwise the
 * anchor of a former sub-tab is added.
 */
export function rewrittenAddress(href: string, currentHash: string, anchor?: string): string {
  const hash = currentHash.replace(/^#/, '')
  if (hash) return `${href}#${hash}`
  return anchor ? `${href}#${anchor}` : href
}
