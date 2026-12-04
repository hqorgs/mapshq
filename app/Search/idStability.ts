/**
 * Id stability between two releases (#58): the share of public ids a client
 * could hold from release N that still name a feature in release N+1.
 *
 * Street ids come from the Tier 1 documents; address ids are a street id plus
 * the house number as stored, read from every Tier 2 store of the release.
 * An id the newer release redirects to a document it serves (#58) counts as
 * kept: a client holding it still gets the feature.
 */

import { readdirSync } from 'node:fs'
import { config } from '@stacksjs/config'
import { join } from 'node:path'
import type { RedirectCounts, RedirectMap, RedirectRow } from './redirects'
import { computeRedirects, readRedirects, writeRedirects } from './redirects'
import { readStreetDocuments } from './release'
import { decodeStreet } from './tier2/codec'
import { openStoreFile } from './tier2/reader'

export interface IdSet { streets: Set<string>, addresses: Set<string> }

export interface StabilityPart {
  /** Ids in the older release. */
  before: number
  /** Of those, ids still present in the newer one. */
  kept: number
  /** Ids only in the newer release. */
  added: number
  /** `kept / before`, 1 when there was nothing to keep. */
  share: number
}

export interface IdStability { streets: StabilityPart, addresses: StabilityPart }

/** Every street and address id a release serves. */
export function releaseIds(dir: string): IdSet {
  const streets = new Set<string>()
  for (const doc of readStreetDocuments(dir)) streets.add(doc.id)
  const addresses = new Set<string>()
  for (const file of readdirSync(dir).filter(f => /^addr-[a-z0-9-]+\.sqlite$/.test(f))) {
    const store = openStoreFile(join(dir, file))
    try {
      for (const row of store.db.query('SELECT id, hn FROM street').iterate() as Iterable<{ id: bigint, hn: Uint8Array }>) {
        for (const e of decodeStreet(row.hn).entries) {
          if (e.isAddress && e.houseNumber) addresses.add(`${row.id}:${e.houseNumber}`)
        }
      }
    }
    finally {
      store.close()
    }
  }
  return { streets, addresses }
}

function part(before: ReadonlySet<string>, after: ReadonlySet<string>, follows: (id: string) => string | undefined): StabilityPart {
  let kept = 0
  let present = 0
  for (const id of before) {
    if (after.has(id)) {
      kept++
      present++
      continue
    }
    const successor = follows(id)
    if (successor !== undefined && after.has(successor))
      kept++
  }
  return { before: before.size, kept, added: after.size - present, share: before.size ? kept / before.size : 1 }
}

/** Stability from `before` to `after`, following `redirects` (the newer release's table) for ids it no longer serves. */
export function idStability(before: IdSet, after: IdSet, redirects: ReadonlyMap<string, RedirectRow> = new Map()): IdStability {
  const street = (id: string): string | undefined => redirects.get(id)?.successor ?? undefined
  const address = (id: string): string | undefined => {
    const colon = id.indexOf(':')
    const successor = street(id.slice(0, colon))
    return successor === undefined ? undefined : `${successor}${id.slice(colon)}`
  }
  return { streets: part(before.streets, after.streets, street), addresses: part(before.addresses, after.addresses, address) }
}

/** Build `toDir`'s redirect table against the release in `fromDir`, carrying `fromDir`'s own table forward. */
export function buildRedirects(fromDir: string, toDir: string, meta: { release: string, previous: string, today?: string }): RedirectCounts {
  const options = { today: meta.today ?? new Date().toISOString().slice(0, 10), tombstoneDays: config.mapshq.ids.tombstoneDays }
  const { redirects, counts } = computeRedirects(readStreetDocuments(fromDir), readStreetDocuments(toDir), readRedirects(fromDir), options)
  writeRedirects(toDir, redirects, meta)
  return counts
}

/** Stability between two release directories, following the newer one's redirects. */
export function releaseStability(fromDir: string, toDir: string): IdStability {
  const redirects: RedirectMap = readRedirects(toDir)
  return idStability(releaseIds(fromDir), releaseIds(toDir), redirects)
}
