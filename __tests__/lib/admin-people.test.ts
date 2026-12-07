import { describe, it, expect } from 'vitest'
import {
  PEOPLE_FOOTER,
  accountDisplayName,
  deletionConfirmLabel,
  deletionConsequences,
  deletionQuestion,
  formatDay,
  isActivatedAccount,
  peopleHeadline,
  personActions,
  personActivity,
  personName,
  personState,
  positionTitle,
  visiblePeople,
  watchingNow,
  watchingSentence,
  type DeletionPreview,
} from '@/lib/admin-people'
import type { AdminUser, InProgressItem } from '@/types/admin'

const NOW = Date.parse('2026-12-07T21:00:00Z')
const TZ = 'UTC'
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

function person(overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'lea@example.test',
    display_name: 'Léa',
    created_at: '2026-10-01T10:00:00Z',
    last_sign_in_at: '2026-12-01T10:00:00Z',
    email_confirmed: true,
    invited_at: '2026-10-01T10:00:00Z',
    invitation_pending: false,
    in_progress_count: 0,
    completed_count: 0,
    total_watch_time_minutes: 0,
    in_progress_items: [],
    is_admin: false,
    is_self: false,
    last_watched: null,
    ...overrides,
  }
}

function film(title: string, updatedAt: string, position = 600): InProgressItem {
  return {
    media_id: `id-${title}`,
    title,
    poster_url: null,
    media_type: 'movie',
    position,
    duration: 7200,
    progress_percent: 8,
    updated_at: updatedAt,
  }
}

function episode(series: string, season: number, number: number, updatedAt: string): InProgressItem {
  return {
    ...film(`Épisode ${number}`, updatedAt),
    media_id: `id-${series}-${season}-${number}`,
    media_type: 'episode',
    series_title: series,
    season_number: season,
    episode_number: number,
  }
}

describe('accounts (shared with the route)', () => {
  it('takes the metadata name, else the part before @', () => {
    expect(accountDisplayName({ display_name: ' Léa ' }, 'x@example.test')).toBe('Léa')
    expect(accountDisplayName({ full_name: 'Marc Dupont' }, 'x@example.test')).toBe('Marc Dupont')
    expect(accountDisplayName({}, 'camille.martin@example.test')).toBe('camille.martin')
    expect(accountDisplayName({ display_name: 42 }, null)).toBe('Cette personne')
  })

  it('counts an account as activated once confirmed or signed in', () => {
    expect(isActivatedAccount({ email_confirmed_at: '2026-01-01', last_sign_in_at: null })).toBe(true)
    expect(isActivatedAccount({ email_confirmed_at: null, last_sign_in_at: '2026-01-01' })).toBe(true)
    expect(isActivatedAccount({ email_confirmed_at: null, last_sign_in_at: null })).toBe(false)
    expect(isActivatedAccount({})).toBe(false)
  })
})

describe('test accounts', () => {
  it('leaves the e2e- accounts out, whatever their case', () => {
    const shown = visiblePeople([
      person({ email: 'lea@example.test' }),
      person({ email: 'e2e-admin@leon.direct' }),
      person({ email: 'E2E-user@leon.direct' }),
      person({ email: 'mae2e-@example.test' }),
    ])
    expect(shown.map((user) => user.email)).toEqual(['lea@example.test', 'mae2e-@example.test'])
  })
})

describe('state', () => {
  it('names an administrator', () => {
    expect(personState(person({ is_admin: true }), NOW, TZ)).toEqual({ label: 'Administrateur', tone: 'neutral' })
  })

  it('marks an invitation never accepted with its date, in the signal colour', () => {
    const pending = person({ invitation_pending: true, invited_at: '2026-12-03T18:00:00Z', last_sign_in_at: null, email_confirmed: false })
    expect(personState(pending, NOW, TZ)).toEqual({ label: 'Invitation envoyée le 3 décembre', tone: 'signal' })
  })

  it('gives the year of an invitation sent another year', () => {
    const pending = person({ invitation_pending: true, invited_at: '2025-11-30T12:00:00Z' })
    expect(personState(pending, NOW, TZ).label).toBe('Invitation envoyée le 30 novembre 2025')
  })

  it('otherwise says the account is active', () => {
    expect(personState(person(), NOW, TZ)).toEqual({ label: 'Compte actif', tone: 'neutral' })
  })
})

describe('activity', () => {
  it('says what the person watches now (position moved less than 5 minutes ago)', () => {
    const user = person({ in_progress_items: [film('Dune', minutesAgo(2))] })
    expect(personActivity(user, NOW, TZ)).toBe('regarde Dune')
  })

  it('names the series and the episode', () => {
    const user = person({ in_progress_items: [episode('Kaamelott', 1, 3, minutesAgo(1))] })
    expect(personActivity(user, NOW, TZ)).toBe('regarde Kaamelott (S1E3)')
  })

  it('uses the dashboard definition: 5 minutes, more than 30 seconds played', () => {
    expect(watchingNow(person({ in_progress_items: [film('Dune', minutesAgo(5))] }), NOW)).toBeNull()
    expect(watchingNow(person({ in_progress_items: [film('Dune', minutesAgo(4.9))] }), NOW)).not.toBeNull()
    expect(watchingNow(person({ in_progress_items: [film('Dune', minutesAgo(1), 30)] }), NOW)).toBeNull()
    // A date in the future is not a playback
    expect(watchingNow(person({ in_progress_items: [film('Dune', minutesAgo(-1))] }), NOW)).toBeNull()
  })

  it('keeps the most recent of two playbacks', () => {
    const user = person({ in_progress_items: [film('Alien', minutesAgo(3)), film('Dune', minutesAgo(1))] })
    expect(watchingNow(user, NOW)).toEqual({ title: 'Dune', episode: null })
  })

  it('otherwise gives the last title seen and its date', () => {
    const user = person({ last_watched: { title: 'Kaamelott', episode: 'S2E1', at: '2026-12-05T21:30:00Z' } })
    expect(personActivity(user, NOW, TZ)).toBe('Kaamelott (S2E1), 5 décembre')
  })

  it('says when the person never signed in, or watched nothing yet', () => {
    expect(personActivity(person({ last_sign_in_at: null }), NOW, TZ)).toBe('Pas encore connecté')
    expect(personActivity(person(), NOW, TZ)).toBe('Rien regardé pour le moment')
  })
})

describe('actions', () => {
  it('offers nothing on oneself or on an administrator', () => {
    expect(personActions(person({ is_self: true, is_admin: true }))).toEqual([])
    expect(personActions(person({ is_admin: true }))).toEqual([])
    expect(personActions(person({ is_self: true }))).toEqual([])
    expect(personActions(person({ is_admin: true, invitation_pending: true }))).toEqual([])
  })

  it('offers to send again or cancel an invitation never accepted', () => {
    expect(personActions(person({ invitation_pending: true }))).toEqual(['resend', 'cancel-invitation'])
  })

  it('offers to delete an active account', () => {
    expect(personActions(person())).toEqual(['delete'])
  })
})

describe('title-sentence', () => {
  it('counts the people in words up to twenty', () => {
    expect(peopleHeadline(0)).toBe("Personne n'a de compte.")
    expect(peopleHeadline(1)).toBe('Une personne.')
    expect(peopleHeadline(12)).toBe('Douze personnes.')
    expect(peopleHeadline(24)).toBe('24 personnes.')
  })

  it('says nobody watches', () => {
    expect(watchingSentence([person(), person({ in_progress_items: [film('Dune', minutesAgo(30))] })], NOW))
      .toBe('Personne ne regarde en ce moment.')
  })

  it('names who watches what', () => {
    const lea = person({ display_name: 'Léa', in_progress_items: [film('Dune', minutesAgo(1))] })
    const marc = person({ display_name: 'Marc', in_progress_items: [episode('Kaamelott', 1, 3, minutesAgo(2))] })
    const sam = person({ display_name: null, email: 'sam@example.test', in_progress_items: [film('Alien', minutesAgo(4))] })
    expect(watchingSentence([lea], NOW)).toBe('Léa regarde Dune.')
    expect(watchingSentence([lea, marc], NOW)).toBe('Léa regarde Dune et Marc regarde Kaamelott (S1E3).')
    expect(watchingSentence([lea, person(), marc, sam], NOW))
      .toBe('Léa regarde Dune, Marc regarde Kaamelott (S1E3) et sam regarde Alien.')
  })

  it('takes the name of a person', () => {
    expect(personName(person({ display_name: 'Léa' }))).toBe('Léa')
    expect(personName(person({ display_name: null, email: 'camille@example.test' }))).toBe('camille')
  })
})

describe('deletion', () => {
  const preview: DeletionPreview = { name: 'Léa', activated: true, favorites: 3, positions: 1, history: 14, requests: 2 }

  it('asks and confirms by naming the person', () => {
    expect(deletionQuestion('Léa', 'delete')).toBe('Supprimer le compte de Léa ?')
    expect(deletionConfirmLabel('Léa', 'delete')).toBe('Supprimer le compte de Léa')
    expect(deletionQuestion('Camille', 'invitation')).toBe("Annuler l'invitation de Camille ?")
    expect(deletionConfirmLabel('Camille', 'invitation')).toBe("Annuler l'invitation de Camille")
  })

  it('lists what will be erased, and says it cannot be undone', () => {
    expect(deletionConsequences(preview, 'delete')).toBe(
      'Le compte est supprimé : la personne ne pourra plus se connecter. Seront aussi effacés : 3 favoris, 1 position de lecture, 14 lignes d\'historique et 2 demandes de films. C\'est irréversible.'
    )
    expect(deletionConsequences({ ...preview, favorites: 0, positions: 0, history: 1, requests: 1 }, 'delete'))
      .toContain('Seront aussi effacés : 1 ligne d\'historique et 1 demande de film.')
  })

  it('says when there is nothing else to erase', () => {
    expect(deletionConsequences({ ...preview, favorites: 0, positions: 0, history: 0, requests: 0 }, 'invitation')).toBe(
      "Le compte jamais activé est supprimé et le lien de l'invitation ne fonctionnera plus. Aucun favori, aucune lecture et aucune demande à effacer. C'est irréversible."
    )
  })

  it('names the series and episode of a position', () => {
    expect(positionTitle(episode('Kaamelott', 2, 4, minutesAgo(60)))).toBe('Kaamelott (S2E4)')
    expect(positionTitle(film('Dune', minutesAgo(60)))).toBe('Dune')
  })
})

describe('bottom of the section', () => {
  it('says test accounts are hidden and what a deletion erases', () => {
    expect(PEOPLE_FOOTER).toBe(
      'Les comptes de test ne sont pas affichés. Supprimer un compte efface ses favoris, ses positions de lecture, son historique et ses demandes de films.'
    )
  })
})

describe('dates', () => {
  it('writes the day and month, the year only for another year', () => {
    expect(formatDay('2026-12-03T18:00:00Z', NOW, TZ)).toBe('3 décembre')
    expect(formatDay('2025-12-03T18:00:00Z', NOW, TZ)).toBe('3 décembre 2025')
    expect(formatDay('pas une date', NOW, TZ)).toBeNull()
  })
})
