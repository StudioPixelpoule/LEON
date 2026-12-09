/**
 * The indicator of the uploads in the header of the site (TÉLÉVERSEMENT-4):
 * shown only while a file is being sent or paused, a few characters long,
 * with the whole sentence of the shell of the admin for screen readers.
 */

import { describe, it, expect } from 'vitest'
import { headerIndicator } from '@/lib/uploads/upload-text'
import type { QueueItem, QueueStatus } from '@/lib/uploads/queue'

function item(key: string, status: QueueStatus, received = 0, size = 100): QueueItem {
  return {
    key, fileName: `${key}.mkv`, size, destination: 'Films', status, received, uploadId: null,
    bytesPerSecond: null, retryAt: status === 'retrying' ? 12_000 : null, message: null, slow: false, path: null,
  }
}

describe('the indicator of the header', () => {
  it('shows the progress of the file being sent, and where it stands in the queue', () => {
    expect(headerIndicator([item('a', 'sending', 43)], 0)).toEqual({ short: '43 %', label: 'Envoi en cours, 43 %', percent: 43, still: false })
    expect(headerIndicator([item('a', 'done', 100), item('b', 'sending', 5), item('c', 'waiting')], 0))
      .toEqual({ short: '2/3 · 5 %', label: 'Envoi 2 sur 3, 5 %', percent: 5, still: false })
    expect(headerIndicator([item('a', 'retrying', 50)], 2_000)).toEqual({
      short: '50 %', label: 'Envoi en attente, nouvel essai dans 10 s', percent: 50, still: false,
    })
  })

  it('stays, still, while paused or waiting', () => {
    expect(headerIndicator([item('a', 'paused', 40)], 0)).toEqual({ short: 'En pause', label: 'Envoi en pause', percent: null, still: true })
    expect(headerIndicator([item('a', 'waiting')], 0)).toMatchObject({ short: 'En attente', still: true })
    expect(headerIndicator([item('a', 'cancelling')], 0)).toMatchObject({ short: 'Annulation…', still: false })
  })

  it('goes away once nothing is under way or paused', () => {
    expect(headerIndicator([], 0)).toBeNull()
    expect(headerIndicator([item('a', 'done', 100), item('b', 'refused')], 0)).toBeNull()
  })
})
