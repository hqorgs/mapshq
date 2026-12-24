/**
 * Whether a Tier 2 store finds its own addresses by coordinate (#240): the
 * release gate's check on the `cell` table reverse geocoding reads (#140).
 *
 * Counting cells is not enough. A store once shipped with every cell present
 * and every street id in them rounded, so no coordinate led to an address.
 */

import { findNearestInCells } from './CellReader'
import { decodeStreet, toDegrees } from './codec'
import { openStoreFile } from './reader'

export const CELL_CHECK_SAMPLE = 500

/** What is wrong with the store's cells, as one sentence for the gate, or null. Reads `sample` streets spread over the file. */
export function cellProblem(file: string, sample = CELL_CHECK_SAMPLE): string | null {
  const store = openStoreFile(file)
  const next = store.db.prepare('SELECT id, hn FROM street WHERE id >= ? ORDER BY id LIMIT 1')
  try {
    const { low, high } = store.db.query('SELECT min(id) AS low, max(id) AS high FROM street').get() as { low: bigint | null, high: bigint | null }
    if (low === null || high === null)
      return null
    const step = (high - low) / BigInt(sample) + 1n
    let from = low
    let checked = 0
    let lost = 0
    let example = ''
    while (from <= high) {
      const row = next.get(from) as { id: bigint, hn: Uint8Array } | null
      if (!row) break
      from = row.id + step
      const address = decodeStreet(row.hn, store.sources).entries.find(e => e.placement !== 'range')
      if (!address) continue
      checked++
      const point = { lat: toDegrees(address.latE6), lng: toDegrees(address.lngE6) }
      const found = store.cell
        ? findNearestInCells(key => (store.cell!.get(key) as { entries: Uint8Array } | null)?.entries, point, 1, Number.POSITIVE_INFINITY)
        : []
      if (found.some(hit => hit.streetId === String(row.id)))
        continue
      lost++
      example ||= `${address.houseNumber} on street ${row.id}`
    }
    return lost ? `${lost.toLocaleString('en')} of ${checked.toLocaleString('en')} sampled addresses are not found at their own coordinates (such as ${example}), so reverse geocoding would miss them.` : null
  }
  finally {
    next.finalize()
    store.close()
  }
}
