/**
 * Golden rows sampled from a real release (#59, #43): full clean addresses
 * as people type them, each expecting its own stable feature id first.
 *
 * Sampling is deterministic for a release and seed: streets are ordered by
 * a seeded hash of their id and taken in that order, one address each, so
 * the same release always yields the same file and a rebuilt release with
 * stable ids (#58) keeps most rows.
 */

import type { GoldenRow } from './golden'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { encodeFeatureId } from './FeatureId'
import { readStreetDocuments } from './release'
import { decodeStreet } from './tier2/codec'
import { openStoreFile } from './tier2/reader'

export interface SampleOptions {
  country: string
  /** Rows wanted. */
  count: number
  seed?: number
}

/** FNV-1a over the text and seed: a stable order that is not the id order. */
function rank(text: string, seed: number): number {
  let h = 0x811C9DC5 ^ seed
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

/** `count` clean address rows for `country` from the release in `dir`. */
export function sampleGoldenRows(dir: string, options: SampleOptions): GoldenRow[] {
  const country = options.country.toUpperCase()
  const seed = options.seed ?? 1
  const file = join(dir, `addr-${country.toLowerCase()}.sqlite`)
  if (!existsSync(file))
    throw new Error(`no Tier 2 store for ${country} in ${dir}`)
  const store = openStoreFile(file)
  try {
    const streets = [...readStreetDocuments(dir)]
      .filter(d => d.country === country && (d.addresses ?? 0) > 0 && d.display?.street)
      .sort((a, b) => rank(a.id, seed) - rank(b.id, seed) || a.id.localeCompare(b.id))
    const rows: GoldenRow[] = []
    for (const doc of streets) {
      if (rows.length >= options.count)
        break
      const hit = store.street.get(BigInt(doc.id)) as { hn: Uint8Array } | null
      if (!hit)
        continue
      const entries = decodeStreet(hit.hn, store.sources).entries.filter(e => e.isAddress && !e.range && e.houseNumber)
      if (!entries.length)
        continue
      const entry = entries[rank(`${doc.id}#`, seed) % entries.length]!
      const locality = doc.display?.locality ?? ''
      rows.push({
        q: `${entry.houseNumber} ${doc.display!.street}${locality ? ` ${locality}` : ''}`.toLowerCase(),
        class: 'clean',
        country,
        expectId: encodeFeatureId({ kind: 'address', id: doc.id, number: entry.houseNumber }),
      })
    }
    return rows
  }
  finally {
    store.close()
  }
}
