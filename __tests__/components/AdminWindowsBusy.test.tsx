// @vitest-environment jsdom
/**
 * Escape does not close the Fiche or the Affiche window while they save
 * (ADMIN-6D); once the saving ends, it does.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MediaDetailModal } from '@/components/admin/components/MediaDetailModal'
import { PosterEditModal } from '@/components/admin/components/PosterEditModal'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function fiche(saving: boolean, closeModal: () => void) {
  const noop = () => {}
  return (
    <MediaDetailModal
      selectedMedia={{ id: 'm1', title: 'Dune', type: 'movie', year: 2024 }}
      deletePreview={null}
      modalMode="edit"
      setModalMode={noop}
      editTitle="Dune"
      setEditTitle={noop}
      editYear="2024"
      setEditYear={noop}
      editTmdbId=""
      setEditTmdbId={noop}
      editPosterUrl=""
      setEditPosterUrl={noop}
      editBackdropUrl=""
      setEditBackdropUrl={noop}
      editTrailerUrl=""
      setEditTrailerUrl={noop}
      saving={saving}
      deleteSourceFiles={false}
      setDeleteSourceFiles={noop}
      handleSaveEdit={async () => {}}
      handleRefreshFromTmdb={async () => {}}
      handleDelete={noop}
      closeModal={closeModal}
    />
  )
}

function poster(saving: boolean, onClose: () => void) {
  const noop = () => {}
  return (
    <PosterEditModal
      type="movie"
      title="Dune"
      searchQuery=""
      setSearchQuery={noop}
      suggestions={[]}
      searching={false}
      saving={saving}
      onSearch={noop}
      onSelect={noop}
      onClose={onClose}
    />
  )
}

describe('admin windows while saving', () => {
  it('keeps the Fiche open on Escape while it saves, and opens it with the focus on its first field', () => {
    const closeModal = vi.fn()
    const { rerender } = render(fiche(true, closeModal))
    expect(document.activeElement).toBe(screen.getByDisplayValue('Dune'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(closeModal).not.toHaveBeenCalled()

    rerender(fiche(false, closeModal))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(closeModal).toHaveBeenCalledTimes(1)
  })

  it('keeps the Affiche window open on Escape while the poster is saved', () => {
    const onClose = vi.fn()
    const { rerender } = render(poster(true, onClose))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()

    rerender(poster(false, onClose))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
