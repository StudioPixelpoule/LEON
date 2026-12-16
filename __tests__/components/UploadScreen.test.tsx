// @vitest-environment jsdom
/**
 * The upload screen (TÉLÉVERSEMENT-2): the two ways of the « Ajouter » panel
 * of the Médiathèque, the preparation of a film and of an episode, a name
 * corrected before sending, the queue with pause and resume, the refusals of
 * the server shown as they are, the cancel confirmed inside the page, and the
 * indicator in the column of the shell. Every request is answered by a
 * stubbed fetch: nothing is ever sent anywhere.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, within, fireEvent, waitFor, act } from '@testing-library/react'
import type { MouseEvent, ReactNode } from 'react'

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ signOut: vi.fn() }),
}))
// A link of the shell is followed by the admin page; here only its click is seen
vi.mock('next/link', () => ({
  default: ({ href, children, onClick, ...rest }: { href: string; children: ReactNode; onClick?: (event: MouseEvent) => void }) => (
    <a href={href} {...rest} onClick={(event) => { event.preventDefault(); onClick?.(event) }}>{children}</a>
  ),
}))

import { ToastContext } from '@/components/admin/Toast/Toast'
import { AdminShell } from '@/components/admin/shell/AdminShell'
import { LibraryScreen } from '@/components/admin/views/LibraryScreen'
import { UploadProvider } from '@/components/admin/uploads/UploadProvider'
import { ADMIN_SECTIONS } from '@/lib/admin-navigation'
import { createUploadQueue } from '@/lib/uploads/queue'
import { createUploadManager } from '@/lib/uploads/manager'
import { KEPT_KEY } from '@/lib/uploads/kept'
import type { UploadFileLike } from '@/lib/uploads/prepare'
import type { EntryLike } from '@/lib/uploads/folder'

const MB = 1024 * 1024
const GB = 1024 * MB
const CHUNK = 25 * MB

const DESTINATIONS = {
  series: [
    { folder: 'Kaamelott', seasons: [{ number: 1, folder: 'Kaamelott S01' }], seasonless: false },
    { folder: 'Severance', seasons: [], seasonless: false },
  ],
}

/** A stand-in for a File: the screen only reads these, and slices it for the chunks */
function file(name: string, size = 60 * MB, lastModified = 1_765_000_000_000): UploadFileLike {
  return { name, size, lastModified, slice: () => new Blob(['x']) }
}

interface Sent {
  method: string
  path: string
  offset: number | null
  body: Record<string, unknown> | null
}

type Override = (sent: Sent) => Response | Promise<Response> | undefined

/**
 * Stubs fetch for the Médiathèque and the uploads. The fake upload server
 * holds `received` per upload and answers each chunk with the next CHUNK bytes.
 */
function stubServer(options: { interrupted?: unknown[] } = {}) {
  const sent: Sent[] = []
  const overrides: Override[] = []
  const uploads = new Map<string, { size: number; received: number }>()
  let ids = 0
  let held: Array<() => void> = []
  let holding = false

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method ?? 'GET'
    const offset = url.searchParams.get('offset')
    const entry: Sent = { method, path: url.pathname, offset: offset === null ? null : Number(offset), body: typeof init?.body === 'string' ? JSON.parse(init.body) : null }
    sent.push(entry)
    for (const override of overrides) {
      const answer = await override(entry)
      if (answer) return answer
    }
    if (url.pathname === '/api/admin/library-search') return Response.json({ success: true, results: { movies: [], series: [] }, total: 0, peopleSearched: true })
    if (url.pathname === '/api/media-requests') return Response.json({ success: true, requests: [] })
    if (method === 'GET' && url.pathname === '/api/admin/uploads') return Response.json({ uploads: options.interrupted ?? [], chunkSize: CHUNK })
    if (method === 'GET' && url.pathname === '/api/admin/uploads/destinations') return Response.json(DESTINATIONS)
    // Nothing is on the NAS yet (TÉLÉVERSEMENT-4)
    if (method === 'POST' && url.pathname === '/api/admin/uploads/present') return Response.json({ present: (entry.body?.files as unknown[]).map(() => false) })
    const id = url.pathname.split('/')[4]
    if (method === 'POST' && url.pathname === '/api/admin/uploads') {
      ids += 1
      uploads.set(`id-${ids}`, { size: entry.body?.size as number, received: 0 })
      return Response.json({ upload: { id: `id-${ids}`, received: 0 }, chunkSize: CHUNK, resumed: false }, { status: 201 })
    }
    const upload = uploads.get(id)
    if (method === 'PUT' && upload) {
      if (holding) {
        await new Promise<void>((resolve, reject) => {
          held.push(resolve)
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })
      }
      if (entry.offset !== upload.received) return Response.json({ error: 'Décalage', code: 'offset-mismatch', received: upload.received }, { status: 409 })
      upload.received = Math.min(upload.size, upload.received + CHUNK)
      return Response.json({ received: upload.received })
    }
    if (method === 'POST' && url.pathname.endsWith('/complete') && upload) return Response.json({ path: 'chemin', kind: 'film' })
    if (method === 'DELETE') {
      uploads.delete(id)
      return Response.json({ success: true })
    }
    return Response.json({ error: 'not stubbed' }, { status: 404 })
  }))

  return {
    sent,
    uploads,
    override: (fn: Override) => overrides.push(fn),
    /** The chunks wait until released (or stopped) */
    hold: () => { holding = true },
    release: () => {
      holding = false
      const waiting = held
      held = []
      for (const resolve of waiting) resolve()
    },
    // The question « already on the NAS? » is a read too
    writes: () => sent.filter((entry) => entry.method !== 'GET' && entry.path.startsWith('/api/admin/uploads') && entry.path !== '/api/admin/uploads/present'),
  }
}

function renderAdmin() {
  const queue = createUploadQueue({
    request: (url, init) => fetch(url, init),
    now: () => Date.now(),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  })
  const library = ADMIN_SECTIONS.find((section) => section.slug === 'mediatheque')!
  render(
    <ToastContext.Provider value={{ addToast: vi.fn(() => 'toast') }}>
      <UploadProvider manager={createUploadManager({ queue, storage: window.localStorage, pageId: 'page-test', now: () => Date.now(), every: () => () => undefined })}>
        <AdminShell location={{ section: library, tab: null }}>
          <LibraryScreen catalog={null} />
        </AdminShell>
      </UploadProvider>
    </ToastContext.Provider>,
  )
  return { queue }
}

async function openUploadWay() {
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }))
  const panel = screen.getByRole('region', { name: 'Ajouter' })
  await waitFor(() => expect(within(panel).getByRole('button', { name: 'Choisir des fichiers' })).toBeTruthy())
  return panel
}

function choose(panel: HTMLElement, files: UploadFileLike[], label = 'Fichiers vidéo à envoyer') {
  const input = within(panel).getByLabelText(label)
  Object.defineProperty(input, 'files', { configurable: true, value: files })
  fireEvent.change(input)
}

/** « Envoyer », once the files are checked against what the NAS holds */
async function clickSend(panel: HTMLElement) {
  const button = within(panel).getByRole('button', { name: 'Envoyer' })
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
  fireEvent.click(button)
}

function group(container: HTMLElement, name: string) {
  return within(container).getByRole('group', { name })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('the « Ajouter » panel', () => {
  it('has two ways: from this device (first) and a file already on the NAS (the former form)', async () => {
    stubServer()
    renderAdmin()
    const panel = await openUploadWay()
    const ways = group(panel, 'Comment ajouter')
    expect(within(ways).getByRole('button', { name: 'Envoyer depuis cet appareil' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(ways).getByRole('button', { name: 'Rattacher un fichier déjà sur le NAS' }))
    expect(within(panel).getByPlaceholderText('/leon/media/films/MonFilm.mkv')).toBeTruthy()
    expect(within(panel).queryByRole('button', { name: 'Choisir des fichiers' })).toBeNull()
  })
})

describe('preparation', () => {
  it('a film goes to « Films », an episode to the closest series and the season of its mark', async () => {
    const server = stubServer()
    renderAdmin()
    const panel = await openUploadWay()
    await waitFor(() => expect(server.sent.some((entry) => entry.path === '/api/admin/uploads/destinations')).toBe(true))
    choose(panel, [file('Dune (2021).mkv', 4 * GB), file('kaamelott.S01E03.mkv', 900 * MB)])

    const film = group(panel, 'Dune (2021).mkv')
    expect(within(group(film, 'Film ou épisode')).getByRole('button', { name: 'Film' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(film).getByText('Films')).toBeTruthy()
    expect(within(film).queryByLabelText('Série')).toBeNull()

    const episode = group(panel, 'kaamelott.S01E03.mkv')
    expect(within(group(episode, 'Film ou épisode')).getByRole('button', { name: 'Épisode' }).getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => expect((within(episode).getByLabelText('Série') as HTMLSelectElement).value).toBe('Kaamelott'))
    expect((within(episode).getByLabelText('Saison') as HTMLInputElement).value).toBe('1')
    expect(within(episode).getByText('Kaamelott / Kaamelott S01')).toBeTruthy()

    // A new series instead
    fireEvent.change(within(episode).getByLabelText('Série'), { target: { value: '/nouvelle' } })
    fireEvent.change(within(episode).getByLabelText('Nom de la nouvelle série'), { target: { value: 'Kaamelott Livre' } })
    expect(within(episode).getByText('Kaamelott Livre / Kaamelott Livre S01')).toBeTruthy()
    expect(server.writes()).toEqual([])
  })

  it('says each refusal before sending, and sends the name once corrected', async () => {
    const server = stubServer()
    renderAdmin()
    const panel = await openUploadWay()
    choose(panel, [file('Dune|cut.mkv'), file('Court.mkv', 10 * MB), file('Affiche.jpg')])

    expect(within(group(panel, 'Dune|cut.mkv')).getByText('Le nom contient un caractère non autorisé (< > | ` $().')).toBeTruthy()
    expect(within(group(panel, 'Court.mkv')).getByText('Le fichier est trop petit pour être un film ou un épisode (50 Mo au moins).')).toBeTruthy()
    expect(within(group(panel, 'Affiche.jpg')).getByText(/^Seuls les fichiers vidéo sont acceptés/)).toBeTruthy()
    const send = within(panel).getByRole('button', { name: 'Envoyer' })
    expect(send.hasAttribute('disabled')).toBe(true)

    // A film named like an episode, an episode without its mark
    const dune = group(panel, 'Dune|cut.mkv')
    fireEvent.change(within(dune).getByLabelText('Nom d\'arrivée'), { target: { value: 'Dune S01E01.mkv' } })
    expect(within(dune).getByText(/^Ce nom contient une marque d'épisode/)).toBeTruthy()
    fireEvent.click(within(group(dune, 'Film ou épisode')).getByRole('button', { name: 'Épisode' }))
    fireEvent.change(within(dune).getByLabelText('Nom d\'arrivée'), { target: { value: 'Dune épisode 1.mkv' } })
    expect(within(dune).getByText('Le nom d\'un épisode doit contenir sa saison et son numéro sous la forme S01E02.')).toBeTruthy()

    fireEvent.click(within(group(dune, 'Film ou épisode')).getByRole('button', { name: 'Film' }))
    fireEvent.change(within(dune).getByLabelText('Nom d\'arrivée'), { target: { value: 'Dune (2021).mkv' } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Retirer Court.mkv' }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Retirer Affiche.jpg' }))
    // Once checked against what the NAS holds (TÉLÉVERSEMENT-4)
    await waitFor(() => expect(send.hasAttribute('disabled')).toBe(false))
    fireEvent.click(send)

    await waitFor(() => expect(server.writes()[0]).toBeTruthy())
    expect(server.writes()[0]).toMatchObject({ method: 'POST', path: '/api/admin/uploads', body: { type: 'film', fileName: 'Dune (2021).mkv', size: 60 * MB } })
  })
})

/** A stand-in for the entry of a dropped folder: `tree` maps names to sub-trees, or to a file (UploadFileLike) */
type Tree = { [name: string]: Tree | UploadFileLike }

function folderEntry(name: string, tree: Tree, parent = ''): EntryLike<UploadFileLike> {
  const fullPath = `${parent}/${name}`
  return {
    isFile: false,
    isDirectory: true,
    name,
    fullPath,
    createReader: () => {
      let given = false
      return {
        readEntries: (success) => {
          const entries = given ? [] : Object.entries(tree).map(([childName, child]) => (
            'slice' in child
              ? { isFile: true, isDirectory: false, name: childName, fullPath: `${fullPath}/${childName}`, file: (done: (file: UploadFileLike) => void) => done(child as UploadFileLike) }
              : folderEntry(childName, child as Tree, fullPath)
          ))
          given = true
          success(entries)
        },
      }
    },
  }
}

function fileEntry(item: UploadFileLike): EntryLike<UploadFileLike> {
  return { isFile: true, isDirectory: false, name: item.name, fullPath: `/${item.name}`, file: (done) => done(item) }
}

function drop(panel: HTMLElement, entries: EntryLike<UploadFileLike>[]) {
  fireEvent.drop(within(panel).getByText(/Glissez-les ici/), {
    dataTransfer: { types: ['Files'], files: [], items: entries.map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry })) },
  })
}

function draftNames(panel: HTMLElement): string[] {
  // The lines of the list, not the problems listed inside them
  const lines = within(panel).getByRole('region', { name: 'À envoyer' }).querySelectorAll(':scope > ul > li')
  return Array.from(lines).map((line) => line.querySelector('p')?.textContent ?? '')
}

describe('a whole season (TÉLÉVERSEMENT-3)', () => {
  it('a dropped folder prepares its videos in order; « Pour tous les épisodes » sets series and season; the late list of folders leaves them alone', async () => {
    const server = stubServer()
    let releaseFolders = () => {}
    const foldersHeld = new Promise<void>((resolve) => { releaseFolders = resolve })
    server.override((sent) => (
      sent.path === '/api/admin/uploads/destinations' ? foldersHeld.then(() => Response.json(DESTINATIONS)) : undefined
    ))
    renderAdmin()
    const panel = await openUploadWay()

    drop(panel, [
      fileEntry(file('Dune (2021).mkv', 4 * GB)),
      folderEntry('Kaamelott', {
        'Saison 2': {
          'Kaamelott S02E10.mkv': file('Kaamelott S02E10.mkv'),
          'Kaamelott S02E01.mkv': file('Kaamelott S02E01.mkv'),
          'Episode 2.mkv': file('Episode 2.mkv'),
          'Kaamelott S02E01.srt': file('Kaamelott S02E01.srt'),
          '.DS_Store': file('.DS_Store'),
        },
      }),
    ])

    await waitFor(() => expect(within(panel).getByText('3 vidéos ajoutées. 2 fichiers ignorés : 1 sous-titre, 1 fichier caché.')).toBeTruthy())
    // Film first, then the episodes: E01, then « Episode 2 » (no mark, after the numbered ones), E10
    expect(draftNames(panel)).toEqual(['Dune (2021).mkv', 'Kaamelott S02E01.mkv', 'Kaamelott S02E10.mkv', 'Episode 2.mkv'])
    const unmarked = group(panel, 'Episode 2.mkv')
    expect(within(group(unmarked, 'Film ou épisode')).getByRole('button', { name: 'Épisode' }).getAttribute('aria-pressed')).toBe('true')
    expect((within(unmarked).getByLabelText('Saison') as HTMLInputElement).value).toBe('2')
    expect(within(unmarked).getByText(/Kaamelott \/ Saison 2/)).toBeTruthy()

    // One setting for the three episodes, while the list of folders is still on its way
    const setting = group(panel, 'Pour tous les épisodes')
    fireEvent.change(within(setting).getByLabelText('Nom de la nouvelle série'), { target: { value: 'Kaamelott (intégrale)' } })
    fireEvent.change(within(setting).getByLabelText('Saison'), { target: { value: 'deux' } })
    expect(within(setting).getByRole('button', { name: 'Appliquer' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(within(setting).getByLabelText('Saison'), { target: { value: '2' } })
    fireEvent.click(within(setting).getByRole('button', { name: 'Appliquer' }))
    expect(within(setting).getByText('Réglé sur les 3 épisodes.')).toBeTruthy()

    releaseFolders()
    await waitFor(() => expect(within(group(panel, 'Kaamelott S02E01.mkv')).getByRole('option', { name: 'Kaamelott' })).toBeTruthy())
    for (const name of ['Kaamelott S02E01.mkv', 'Kaamelott S02E10.mkv', 'Episode 2.mkv']) {
      const line = group(panel, name)
      expect((within(line).getByLabelText('Série') as HTMLSelectElement).value).toBe('/nouvelle')
      expect((within(line).getByLabelText('Nom de la nouvelle série') as HTMLInputElement).value).toBe('Kaamelott (intégrale)')
      expect(within(line).getByText('Kaamelott (intégrale) / Kaamelott (intégrale) S02')).toBeTruthy()
    }
    // The film is left alone
    expect(within(group(group(panel, 'Dune (2021).mkv'), 'Film ou épisode')).getByRole('button', { name: 'Film' }).getAttribute('aria-pressed')).toBe('true')

    // Each line stays editable, with its own checks
    fireEvent.change(within(unmarked).getByLabelText('Nom d\'arrivée'), { target: { value: 'Kaamelott S02E02.mkv' } })
    await clickSend(panel)

    // Sent in order: the film, then E01, E02, E10
    await waitFor(() => expect(server.writes().filter((entry) => entry.path === '/api/admin/uploads')).toHaveLength(4), { timeout: 5000 })
    expect(server.writes().filter((entry) => entry.path === '/api/admin/uploads').map((entry) => entry.body?.fileName)).toEqual([
      'Dune (2021).mkv', 'Kaamelott S02E01.mkv', 'Kaamelott S02E02.mkv', 'Kaamelott S02E10.mkv',
    ])
  })

  it('« Choisir un dossier » prepares the videos of the folder chosen, with what their path says', async () => {
    const server = stubServer()
    renderAdmin()
    const panel = await openUploadWay()
    await waitFor(() => expect(server.sent.some((entry) => entry.path === '/api/admin/uploads/destinations')).toBe(true))
    const inFolder = (relativePath: string) => ({ ...file(relativePath.split('/').pop() ?? ''), webkitRelativePath: relativePath })
    choose(panel, [
      inFolder('Mad Men/Season 01/Mad.Men.S01E02.mkv'),
      inFolder('Mad Men/Season 01/Mad.Men.S01E01.mkv'),
      inFolder('Mad Men/Season 01/cover.jpg'),
    ], 'Dossier à envoyer')

    expect(within(panel).getByText('2 vidéos ajoutées. 1 fichier ignoré : 1 image.')).toBeTruthy()
    expect(draftNames(panel)).toEqual(['Mad.Men.S01E01.mkv', 'Mad.Men.S01E02.mkv'])
    expect((within(group(panel, 'Mad.Men.S01E01.mkv')).getByLabelText('Nom de la nouvelle série') as HTMLInputElement).value).toBe('Mad Men')
    expect(group(panel, 'Pour tous les épisodes')).toBeTruthy()
    expect(server.writes()).toEqual([])
  })
})

describe('the queue', () => {
  it('sends, pauses and resumes; an arrived file says what comes next', async () => {
    const server = stubServer()
    renderAdmin()
    const panel = await openUploadWay()
    server.hold()
    choose(panel, [file('Dune (2021).mkv')])
    await clickSend(panel)

    const queue = within(panel).getByRole('region', { name: 'File d\'envoi' })
    const row = group(queue, 'Dune (2021).mkv')
    await waitFor(() => expect(within(row).getByText('Envoi')).toBeTruthy())
    expect(within(row).getByText('Films · 60 Mo')).toBeTruthy()
    expect(within(row).getByRole('progressbar', { name: 'Progression de Dune (2021).mkv' }).getAttribute('aria-valuenow')).toBe('0')

    fireEvent.click(within(row).getByRole('button', { name: 'Pause' }))
    await waitFor(() => expect(within(row).getByText('En pause')).toBeTruthy())
    expect(within(row).queryByRole('button', { name: 'Pause' })).toBeNull()

    server.release()
    fireEvent.click(within(row).getByRole('button', { name: 'Reprendre' }))
    await waitFor(() => expect(within(row).getByText('Terminé')).toBeTruthy())
    expect(within(row).getByText('Arrivé. LEON va le reconnaître puis le convertir.')).toBeTruthy()
    expect(within(row).getByRole('link', { name: 'Voir Transcodage' }).getAttribute('href')).toBe('/admin?vue=transcodage')
    expect(server.sent.filter((entry) => entry.method === 'PUT').map((entry) => entry.offset)).toEqual([0, 0, CHUNK, 2 * CHUNK])

    fireEvent.click(within(row).getByRole('button', { name: 'Retirer' }))
    expect(within(panel).queryByRole('region', { name: 'File d\'envoi' })).toBeNull()
  })

  it('shows the refusals of the server as they are', async () => {
    const server = stubServer()
    const message = 'Place insuffisante sur le NAS : 12,0 Go libres, il faut 40,0 Go pour le fichier et 20,0 Go de marge.'
    server.override((sent) => (sent.method === 'POST' && sent.body?.fileName === 'Gros.mkv'
      ? Response.json({ error: message, code: 'insufficient-space' }, { status: 507 }) : undefined))
    server.override((sent) => (sent.method === 'POST' && sent.body?.fileName === 'Heat.mkv'
      ? Response.json({ error: 'Un fichier du même nom existe déjà : Heat.mkv. Rien n\'est écrasé.', code: 'already-exists' }, { status: 409 }) : undefined))
    renderAdmin()
    const panel = await openUploadWay()
    choose(panel, [file('Gros.mkv'), file('Heat.mkv')])
    await clickSend(panel)

    const queue = within(panel).getByRole('region', { name: 'File d\'envoi' })
    await waitFor(() => expect(within(group(queue, 'Heat.mkv')).getByText('Refusé')).toBeTruthy())
    expect(within(group(queue, 'Gros.mkv')).getByText(message)).toBeTruthy()
    expect(within(group(queue, 'Heat.mkv')).getByText('Un fichier du même nom existe déjà : Heat.mkv. Rien n\'est écrasé.')).toBeTruthy()
    expect(within(group(queue, 'Heat.mkv')).getByRole('button', { name: 'Retirer' })).toBeTruthy()
  })

  it('outside the NAS, the refusal is said once at the top, and a file sent is refused with it', async () => {
    const server = stubServer()
    const message = 'Cette action ne fonctionne que sur le LEON du NAS.'
    server.override((sent) => (sent.path.startsWith('/api/admin/uploads')
      ? Response.json({ success: false, error: message, code: 'nas-only' }, { status: 503 }) : undefined))
    renderAdmin()
    const panel = await openUploadWay()

    expect(await within(panel).findByRole('alert')).toHaveProperty('textContent', message)
    // The usual notes of a failed reading are not added to it
    expect(within(panel).queryByText(/Liste des séries indisponible/)).toBeNull()
    expect(within(panel).queryByText(/Les envois interrompus n'ont pas pu être lus/)).toBeNull()

    choose(panel, [file('Heat.mkv')])
    expect(within(panel).queryByText(/Impossible de vérifier ce qui est déjà sur le NAS/)).toBeNull()
    await clickSend(panel)
    const queue = within(panel).getByRole('region', { name: 'File d\'envoi' })
    await waitFor(() => expect(within(group(queue, 'Heat.mkv')).getByText('Refusé')).toBeTruthy())
    expect(within(group(queue, 'Heat.mkv')).getByText(message)).toBeTruthy()
    expect(server.writes().filter((entry) => entry.method === 'POST')).toHaveLength(1)
  })

  it('« Annuler » asks inside the page; « Continuer l\'envoi » keeps it, « Annuler l\'envoi » erases it on the server', async () => {
    const server = stubServer()
    const dialogs = vi.spyOn(window, 'confirm')
    renderAdmin()
    const panel = await openUploadWay()
    server.hold()
    choose(panel, [file('Dune (2021).mkv')])
    await clickSend(panel)
    const queue = within(panel).getByRole('region', { name: 'File d\'envoi' })
    const row = group(queue, 'Dune (2021).mkv')
    await waitFor(() => expect(within(row).getByText('Envoi')).toBeTruthy())

    const cancel = within(row).getByRole('button', { name: 'Annuler' })
    fireEvent.click(cancel)
    const confirm = group(row, 'Confirmer l\'annulation de Dune (2021).mkv')
    expect(within(confirm).getByText('Annuler l\'envoi de « Dune (2021).mkv » ?')).toBeTruthy()
    expect(document.activeElement).toBe(within(confirm).getByRole('button', { name: 'Continuer l\'envoi' }))

    // Escape keeps it, and gives the focus back
    fireEvent.keyDown(confirm, { key: 'Escape' })
    expect(within(row).queryByRole('group', { name: 'Confirmer l\'annulation de Dune (2021).mkv' })).toBeNull()
    expect(document.activeElement).toBe(within(row).getByRole('button', { name: 'Annuler' }))
    expect(server.writes().some((entry) => entry.method === 'DELETE')).toBe(false)

    fireEvent.click(within(row).getByRole('button', { name: 'Annuler' }))
    fireEvent.click(within(group(row, 'Confirmer l\'annulation de Dune (2021).mkv')).getByRole('button', { name: 'Annuler l\'envoi' }))
    await waitFor(() => expect(within(panel).queryByRole('region', { name: 'File d\'envoi' })).toBeNull())
    expect(server.writes().at(-1)).toMatchObject({ method: 'DELETE', path: '/api/admin/uploads/id-1' })
    expect(dialogs).not.toHaveBeenCalled()
  })
})

describe('resume after a reload', () => {
  const INTERRUPTED = {
    id: '6f1c2b4e-1111-4222-8333-944455556666', kind: 'episode', fileName: 'Severance S01E02.mkv', size: 60 * MB,
    lastModified: 1_765_000_000_000, received: 50 * MB, destination: 'Severance/Severance S01/Severance S01E02.mkv',
    createdAt: '2026-12-08T10:00:00.000Z', updatedAt: '2026-12-08T10:05:00.000Z',
  }

  it('lists it; the same file chosen again goes on from the bytes received, another one is refused', async () => {
    const server = stubServer({ interrupted: [INTERRUPTED] })
    server.uploads.set(INTERRUPTED.id, { size: INTERRUPTED.size, received: INTERRUPTED.received })
    renderAdmin()
    const panel = await openUploadWay()
    const list = await within(panel).findByRole('region', { name: 'Envois interrompus' })
    const row = group(list, 'Severance S01E02.mkv')
    expect(within(row).getByText('Severance / Severance S01 · reçu 50 Mo sur 60 Mo')).toBeTruthy()

    fireEvent.click(within(row).getByRole('button', { name: 'Reprendre' }))
    choose(panel, [file('Severance S01E02.mkv', 60 * MB, 1_700_000_000_000)], 'Fichier à reprendre')
    expect(within(row).getByText(/a été modifié depuis le début de l'envoi/)).toBeTruthy()

    fireEvent.click(within(row).getByRole('button', { name: 'Reprendre' }))
    choose(panel, [file('Severance S01E02.mkv')], 'Fichier à reprendre')
    const queue = within(panel).getByRole('region', { name: 'File d\'envoi' })
    await waitFor(() => expect(within(group(queue, 'Severance S01E02.mkv')).getByText('Terminé')).toBeTruthy())
    expect(within(panel).queryByRole('region', { name: 'Envois interrompus' })).toBeNull()
    expect(server.writes().map((entry) => `${entry.method} ${entry.offset ?? ''}`)).toEqual([`PUT ${50 * MB}`, 'POST '])
  })

  it('« Abandonner » asks inside the page, then erases it', async () => {
    const server = stubServer({ interrupted: [INTERRUPTED] })
    renderAdmin()
    const panel = await openUploadWay()
    const row = group(await within(panel).findByRole('region', { name: 'Envois interrompus' }), 'Severance S01E02.mkv')
    fireEvent.click(within(row).getByRole('button', { name: 'Abandonner' }))
    const confirm = group(row, 'Confirmer l\'abandon de Severance S01E02.mkv')
    expect(within(confirm).getByText('Les 50 Mo déjà reçus seront effacés du NAS ; il faudra tout envoyer à nouveau.')).toBeTruthy()
    fireEvent.click(within(confirm).getByRole('button', { name: 'Abandonner l\'envoi' }))
    await waitFor(() => expect(within(panel).queryByRole('region', { name: 'Envois interrompus' })).toBeNull())
    expect(server.writes()).toMatchObject([{ method: 'DELETE', path: `/api/admin/uploads/${INTERRUPTED.id}` }])
  })
})

describe('after a reload: the message, and the folder dropped again (TÉLÉVERSEMENT-4)', () => {
  const SIZE = 60 * MB
  const DATE = 1_765_000_000_000
  const STARTED = {
    id: '7a2c3d4e-2222-4333-8444-955566667777', kind: 'episode', fileName: 'OVNIs S01E02.mkv', size: SIZE,
    lastModified: DATE, received: 25 * MB, destination: 'OVNIs/OVNIs S01/OVNIs S01E02.mkv',
    createdAt: '2026-12-09T10:00:00.000Z', updatedAt: '2026-12-09T10:05:00.000Z',
  }
  const OVNIS = { folder: 'OVNIs', seasons: [{ number: 1, folder: 'OVNIs S01' }], seasonless: false }

  /** What the page reloaded left in this browser: E02 started, E03 waiting its turn */
  function leftBehind() {
    const kept = (name: string, uploadId: string | null) => ({
      deviceName: name, size: SIZE, lastModified: DATE, kind: 'episode', fileName: name, series: 'OVNIs',
      destination: 'OVNIs / OVNIs S01', uploadId,
    })
    window.localStorage.setItem(KEPT_KEY, JSON.stringify({
      version: 1,
      pages: { reloaded: { seenAt: Date.now() - 2000, closed: true, files: [kept('OVNIs S01E02.mkv', STARTED.id), kept('OVNIs S01E03.mkv', null)], leftovers: [] } },
    }))
  }

  it('says what was not sent; dropped again, the episode on the NAS is set aside, the started one goes on, the new one is sent', async () => {
    leftBehind()
    const server = stubServer({ interrupted: [STARTED] })
    server.uploads.set(STARTED.id, { size: SIZE, received: STARTED.received })
    server.override((sent) => (sent.path === '/api/admin/uploads/destinations' ? Response.json({ series: [...DESTINATIONS.series, OVNIS] }) : undefined))
    server.override((sent) => (sent.path === '/api/admin/uploads/present'
      ? Response.json({ present: (sent.body?.files as Array<{ fileName: string }>).map((entry) => entry.fileName === 'OVNIs S01E01.mkv') })
      : undefined))
    renderAdmin()
    const panel = await openUploadWay()

    const leftovers = await within(panel).findByRole('region', { name: 'Pas encore envoyés' })
    await waitFor(() => expect(within(leftovers).getByText(
      '2 fichiers d\'OVNIs n\'ont pas été envoyés (dont 1 commencé). Redéposez le dossier ou les fichiers pour continuer.',
    )).toBeTruthy())

    drop(panel, [folderEntry('OVNIs', {
      'OVNIs S01E01.mkv': file('OVNIs S01E01.mkv', SIZE, DATE),
      'OVNIs S01E02.mkv': file('OVNIs S01E02.mkv', SIZE, DATE),
      'OVNIs S01E03.mkv': file('OVNIs S01E03.mkv', SIZE, DATE),
    })])

    await waitFor(() => expect(within(panel).getByText('Envoi interrompu repris tout seul : « OVNIs S01E02.mkv », à partir des 25 Mo déjà reçus par le NAS.')).toBeTruthy())
    await waitFor(() => expect(within(panel).getByText('Déjà envoyé, écarté : « OVNIs S01E01.mkv » est déjà sur le NAS à sa destination.')).toBeTruthy())
    expect(draftNames(panel)).toEqual(['OVNIs S01E03.mkv'])
    // Only the one never started is left to say
    expect(within(panel).getByText('L\'épisode d\'OVNIs « OVNIs S01E03.mkv » n\'a pas été envoyé. Redéposez le fichier ou son dossier pour continuer.')).toBeTruthy()

    await clickSend(panel)
    const queue = within(panel).getByRole('region', { name: 'File d\'envoi' })
    await waitFor(() => expect(within(queue).getAllByText('Terminé')).toHaveLength(2), { timeout: 5000 })
    expect(within(panel).queryByRole('region', { name: 'Pas encore envoyés' })).toBeNull()
    // The started one went on from its bytes, never opened again; only E03 was opened; E01 never
    const writes = server.writes().map((entry) => `${entry.method} ${entry.path}${entry.offset === null ? '' : `?offset=${entry.offset}`}`)
    expect(writes[0]).toBe(`PUT /api/admin/uploads/${STARTED.id}?offset=${25 * MB}`)
    expect(server.writes().filter((entry) => entry.method === 'POST' && entry.path === '/api/admin/uploads').map((entry) => entry.body?.fileName)).toEqual(['OVNIs S01E03.mkv'])
    expect(window.localStorage.getItem(KEPT_KEY)).toBeNull()
  })

  it('« Tout oublier » asks inside the page, erases the started upload like « Abandonner », and clears the message', async () => {
    leftBehind()
    const server = stubServer({ interrupted: [STARTED] })
    renderAdmin()
    const panel = await openUploadWay()
    const leftovers = await within(panel).findByRole('region', { name: 'Pas encore envoyés' })
    await within(panel).findByRole('region', { name: 'Envois interrompus' })

    fireEvent.click(within(leftovers).getByRole('button', { name: 'Tout oublier' }))
    const confirm = group(leftovers, 'Confirmer l\'oubli des fichiers pas encore envoyés')
    expect(within(confirm).getByText('Oublier ces 2 fichiers ?')).toBeTruthy()
    expect(within(confirm).getByText('L\'envoi commencé de « OVNIs S01E02.mkv » sera effacé du NAS (25 Mo reçus) ; il faudra tout envoyer à nouveau.')).toBeTruthy()
    fireEvent.click(within(confirm).getByRole('button', { name: 'Garder' }))
    expect(server.writes()).toEqual([])

    fireEvent.click(within(leftovers).getByRole('button', { name: 'Tout oublier' }))
    fireEvent.click(within(group(leftovers, 'Confirmer l\'oubli des fichiers pas encore envoyés')).getByRole('button', { name: 'Oublier les fichiers' }))
    await waitFor(() => expect(within(panel).queryByRole('region', { name: 'Pas encore envoyés' })).toBeNull())
    expect(within(panel).queryByRole('region', { name: 'Envois interrompus' })).toBeNull()
    expect(server.writes()).toMatchObject([{ method: 'DELETE', path: `/api/admin/uploads/${STARTED.id}` }])
    expect(window.localStorage.getItem(KEPT_KEY)).toBeNull()
  })
})

describe('the indicator in the column of the shell', () => {
  it('shows where the queue stands, stays when the panel is closed, and opens the panel again', async () => {
    const server = stubServer()
    renderAdmin()
    const panel = await openUploadWay()
    server.hold()
    choose(panel, [file('Dune (2021).mkv'), file('Heat (1995).mkv')])
    await clickSend(panel)

    const nav = screen.getByRole('navigation', { name: 'Administration' })
    await waitFor(() => expect(within(nav).getByText('Envoi 1 sur 2, 0 %')).toBeTruthy())

    // The panel closed, the upload goes on
    fireEvent.click(within(panel).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('region', { name: 'Ajouter' })).toBeNull()
    await act(async () => server.release())
    await waitFor(() => expect(within(nav).getByText('2 envois terminés')).toBeTruthy())

    fireEvent.click(within(nav).getByRole('link', { name: /^2 envois terminés/ }))
    const reopened = await screen.findByRole('region', { name: 'Ajouter' })
    expect(within(group(reopened, 'Comment ajouter')).getByRole('button', { name: 'Envoyer depuis cet appareil' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(reopened).getAllByText('Terminé')).toHaveLength(2)
  })
})
