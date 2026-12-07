/**
 * Admin navigation: the four entries of the admin shell, their temporary
 * sub-tabs, and the mapping between the address (/admin?vue=…&onglet=…)
 * and the view that is shown.
 *
 * Rule: any value that does not name an existing screen falls back to the
 * dashboard. Only a missing `onglet` on an entry that has sub-tabs opens
 * that entry's first sub-tab.
 */

import type { AdminView } from '@/types/admin'

export const ADMIN_PATH = '/admin'
export const SECTION_PARAM = 'vue'
export const TAB_PARAM = 'onglet'

export interface AdminTabDef {
  slug: string
  label: string
  view: AdminView
  /** The view opens on its own title-sentence: the shell keeps the entry title for screen readers only */
  ownHeadline?: boolean
}

export interface AdminSectionDef {
  slug: string
  label: string
  /** View shown by an entry without sub-tabs (null when the entry has sub-tabs) */
  view: AdminView | null
  /** Temporary sub-tabs (empty when the entry shows a single view) */
  tabs: readonly AdminTabDef[]
}

export const ADMIN_SECTIONS: readonly AdminSectionDef[] = [
  { slug: 'tableau-de-bord', label: 'Tableau de bord', view: 'dashboard', tabs: [] },
  {
    slug: 'mediatheque',
    label: 'Médiathèque',
    view: null,
    tabs: [
      { slug: 'bibliotheque', label: 'Bibliothèque', view: 'library', ownHeadline: true },
      { slug: 'affiches', label: 'Affiches', view: 'posters' },
      { slug: 'generiques', label: 'Génériques', view: 'credits' },
      { slug: 'demandes', label: 'Demandes', view: 'requests' },
      { slug: 'scanner', label: 'Scanner', view: 'scan' },
    ],
  },
  { slug: 'transcodage', label: 'Transcodage', view: 'transcode', tabs: [] },
  {
    slug: 'personnes',
    label: 'Personnes',
    view: null,
    tabs: [
      { slug: 'utilisateurs', label: 'Utilisateurs', view: 'users' },
      { slug: 'activite', label: 'Activité', view: 'activity' },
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
    // An entry without sub-tabs knows no `onglet` value
    if (tabSlug !== null) return fallback
    const location: AdminLocation = { section, tab: null }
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
  return DASHBOARD_LOCATION
}

/** Canonical address of a location */
export function adminHref(location: AdminLocation): string {
  if (location.section === DASHBOARD_SECTION) return ADMIN_PATH

  const params = new URLSearchParams({ [SECTION_PARAM]: location.section.slug })
  if (location.tab) params.set(TAB_PARAM, location.tab.slug)
  return `${ADMIN_PATH}?${params.toString()}`
}
