/**
 * Id stability between two releases (#58): the share of public ids a client
 * could hold from release N that still name a feature in release N+1.
 *
 * Street ids come from the Tier 1 documents; address ids are a street id plus
 * the house number as stored, read from every Tier 2 store of the release.
 * An id the newer release redirects to a document it serves (#58) counts as
 * kept: a client holding it still gets the feature.
 */

import { existsSync, readdirSync } from 'node:fs'
import { config } from '@stacksjs/config'
import { join } from 'node:path'
import type { RedirectCounts, RedirectRow } from './redirects'
import { CompactIdSet, computeRedirectsTwoPass, openRedirects, readRedirects, REDIRECTS_FILE, writeRedirects } from './redirects'
import { houseNumberForms } from './registryNumber'
import { streamStreetDocuments } from './release'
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
export async function releaseIds(dir: string): Promise<IdSet> {
  const streets = new Set<string>()
  for await (const doc of streamStreetDocuments(dir)) streets.add(doc.id)
  const addresses = new Set<string>()
  for (const file of readdirSync(dir).filter(f => /^addr-[a-z0-9-]+\.sqlite$/.test(f))) {
    const store = openStoreFile(join(dir, file))
    try {
      for (const row of store.db.query('SELECT id, hn FROM street').iterate() as Iterable<{ id: bigint, hn: Uint8Array }>) {
        for (const e of decodeStreet(row.hn).entries) {
          if (e.isAddress && !e.range && e.houseNumber) addresses.add(`${row.id}:${e.houseNumber}`)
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
export async function buildRedirects(fromDir: string, toDir: string, meta: { release: string, previous: string, today?: string }): Promise<RedirectCounts> {
  const options = { today: meta.today ?? new Date().toISOString().slice(0, 10), tombstoneDays: config.mapshq.ids.tombstoneDays }
  // Streamed: a full release's largest street file is past the longest string a JS engine holds.
  const { redirects, counts } = await computeRedirectsTwoPass(() => streamStreetDocuments(fromDir), () => streamStreetDocuments(toDir), readRedirects(fromDir), options)
  writeRedirects(toDir, redirects, { ...meta, countries: counts.countries })
  return counts
}

/** The address house numbers of one street, and the other numbers that find the same houses. */
interface StreetNumbers {
  numbers: Set<string>
  /** Parts of two-part numbers (#241): `677` and `10` of `677/10`. Ids from before they were read name one part. */
  parts: Set<string>
}

/** Read them from one encoded Tier 2 street blob. */
function streetHouseNumbers(hn: Uint8Array): StreetNumbers {
  const numbers = new Set<string>()
  const parts = new Set<string>()
  for (const e of decodeStreet(hn).entries) {
    if (!e.isAddress || e.range || !e.houseNumber) continue
    numbers.add(e.houseNumber)
    if (e.registry !== undefined) {
      for (const form of houseNumberForms(e.houseNumber)) parts.add(form)
    }
  }
  return { numbers, parts }
}

const resolves = (street: StreetNumbers | null, houseNumber: string): boolean =>
  street !== null && (street.numbers.has(houseNumber) || street.parts.has(houseNumber))

/**
 * Stability between two release directories, following the newer one's redirects.
 *
 * Streams Tier 2 `addr-*.sqlite` shards one street at a time instead of loading
 * hundreds of millions of `"streetId:houseNumber"` strings into JS Sets, keeping
 * memory bounded (~50 MB) even on full North America + Europe releases.
 */
export async function releaseStability(fromDir: string, toDir: string): Promise<IdStability> {
  const redirectsPath = join(toDir, REDIRECTS_FILE)
  const redirectFile = existsSync(redirectsPath) ? openRedirects(redirectsPath) : null
  const followStreet = (id: string): string | undefined => {
    const s = redirectFile?.get(id)
    return typeof s === 'string' ? s : undefined
  }

  const fromShardFiles = readdirSync(fromDir).filter(f => /^addr-[a-z0-9-]+\.sqlite$/.test(f))
  const toShardFiles = readdirSync(toDir).filter(f => /^addr-[a-z0-9-]+\.sqlite$/.test(f))
  const toStores = toShardFiles.map(f => ({ file: f, store: openStoreFile(join(toDir, f)) }))
  const toByFile = new Map(toStores.map(s => [s.file, s.store]))

  try {
    // 1. Street stability (Tier 1 ids) using compact BigUint64Array sets (~8 B/id).
    const toStreets = new CompactIdSet()
    for await (const doc of streamStreetDocuments(toDir)) toStreets.add(doc.id)
    toStreets.freeze()
    const fromStreets = new CompactIdSet()
    for await (const doc of streamStreetDocuments(fromDir)) fromStreets.add(doc.id)
    fromStreets.freeze()
    let streetsKept = 0
    let streetsPresent = 0
    for (const id of fromStreets) {
      if (toStreets.has(id)) {
        streetsKept++
        streetsPresent++
      }
      else {
        const successor = followStreet(id)
        if (successor !== undefined && toStreets.has(successor))
          streetsKept++
      }
    }
    const streetsBefore = fromStreets.size
    const streets: StabilityPart = {
      before: streetsBefore,
      kept: streetsKept,
      added: toStreets.size - streetsPresent,
      share: streetsBefore ? streetsKept / streetsBefore : 1,
    }

    // 2. Address stability: stream Tier 2 shards without building 300M+ string Sets.
    let totalAfterAddresses = 0
    for (const { store } of toStores) {
      for (const row of store.db.query('SELECT hn FROM street').iterate() as Iterable<{ hn: Uint8Array }>)
        totalAfterAddresses += streetHouseNumbers(row.hn).numbers.size
    }

    const lookupInTo = (id: bigint, preferredFile: string): Uint8Array | null => {
      const preferred = toByFile.get(preferredFile)
      if (preferred) {
        const hit = preferred.street.get(id) as { hn: Uint8Array } | null
        if (hit) return hit.hn
      }
      for (const { file, store } of toStores) {
        if (file === preferredFile) continue
        const hit = store.street.get(id) as { hn: Uint8Array } | null
        if (hit) return hit.hn
      }
      return null
    }

    let addrBefore = 0
    let addrKept = 0
    let addrPresent = 0
    for (const file of fromShardFiles) {
      const fromStore = openStoreFile(join(fromDir, file))
      try {
        for (const row of fromStore.db.query('SELECT id, hn FROM street').iterate() as Iterable<{ id: bigint, hn: Uint8Array }>) {
          const fromNums = streetHouseNumbers(row.hn).numbers
          if (fromNums.size === 0) continue
          addrBefore += fromNums.size

          const directBlob = lookupInTo(row.id, file)
          const directNums = directBlob ? streetHouseNumbers(directBlob) : null

          let succNums: StreetNumbers | null | undefined
          const getSuccNums = (): StreetNumbers | null => {
            if (succNums !== undefined) return succNums
            const succ = followStreet(row.id.toString())
            if (!succ) {
              succNums = null
              return null
            }
            const blob = lookupInTo(BigInt(succ), file)
            succNums = blob ? streetHouseNumbers(blob) : null
            return succNums
          }

          for (const hn of fromNums) {
            if (directNums?.numbers.has(hn)) {
              addrKept++
              addrPresent++
            }
            else if (resolves(directNums, hn) || resolves(getSuccNums(), hn)) {
              addrKept++
            }
          }
        }
      }
      finally {
        fromStore.close()
      }
    }

    const addresses: StabilityPart = {
      before: addrBefore,
      kept: addrKept,
      added: totalAfterAddresses - addrPresent,
      share: addrBefore ? addrKept / addrBefore : 1,
    }
    return { streets, addresses }
  }
  finally {
    for (const { store } of toStores) store.close()
    redirectFile?.close()
  }
}
