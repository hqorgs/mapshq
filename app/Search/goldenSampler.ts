/**
 * Golden rows sampled from a real release (#59, #43, #26): clean addresses,
 * street-only rows (for street-level countries such as Great Britain), and
 * unit postcodes, each expecting its own stable feature id first.
 *
 * Sampling is deterministic for a release and seed: candidates are ordered by
 * a seeded hash of their id and taken in that order, so the same release always
 * yields the same file and a rebuilt release with stable ids (#58) keeps most rows.
 */

import type { GoldenRow } from './golden'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { encodeFeatureId } from './FeatureId'
import { readStreetDocuments } from './release'
import { decodeStreet } from './tier2/codec'
import { openStoreFile } from './tier2/reader'

export type GoldenSampleMode = 'address' | 'street' | 'postcode' | 'street-and-postcode'

export interface SampleOptions {
  country: string
  /** Rows wanted. */
  count: number
  seed?: number
  /** What feature level to sample. Defaults to `'address'`. */
  mode?: GoldenSampleMode
}

/** FNV-1a over the text and seed: a stable order that is not the id order. */
function rank(text: string, seed: number): number {
  let h = 0x811C9DC5 ^ seed
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

/** Compact uppercase postcode key matching Tier 2 postcode storage and feature ids. */
function compactPostcode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Clean street-level golden rows (works for `n_addr: 0` street-only sources like OS Open Names, #26). */
export function sampleStreetGoldenRows(dir: string, options: Omit<SampleOptions, 'mode'>): GoldenRow[] {
  const country = options.country.toUpperCase()
  const seed = options.seed ?? 1
  const streets = [...readStreetDocuments(dir)]
    .filter(d => d.country === country && (d.kind === undefined || d.kind === 'street') && d.display?.street)
    .sort((a, b) => rank(a.id, seed) - rank(b.id, seed) || a.id.localeCompare(b.id))

  const rows: GoldenRow[] = []
  for (const doc of streets) {
    if (rows.length >= options.count)
      break
    const locality = doc.display?.locality ?? ''
    const postcode = doc.display?.postcode ?? ''
    const suffix = [locality, postcode].filter(Boolean).join(' ')
    rows.push({
      q: `${doc.display!.street}${suffix ? ` ${suffix}` : ''}`.toLowerCase(),
      class: 'clean',
      country,
      expectId: encodeFeatureId({ kind: 'street', id: doc.id }),
    })
  }
  return rows
}

/** Clean unit-postcode golden rows sampled from Tier 2 `postcode` rows paired with Tier 1 postcode-area docs (#26). */
export function samplePostcodeGoldenRows(dir: string, options: Omit<SampleOptions, 'mode'>): GoldenRow[] {
  const country = options.country.toUpperCase()
  const seed = options.seed ?? 1
  const file = join(dir, `addr-${country.toLowerCase()}.sqlite`)
  if (!existsSync(file))
    throw new Error(`no Tier 2 store for ${country} in ${dir}`)

  const areaByCode = new Map<string, string>()
  for (const doc of readStreetDocuments(dir)) {
    if (doc.country !== country || doc.kind !== 'postcode')
      continue
    const codes = [...(doc.postcodes ?? []), doc.display?.postcode ?? '', doc.name]
    for (const c of codes) {
      const compact = compactPostcode(c)
      if (compact && !areaByCode.has(compact))
        areaByCode.set(compact, doc.id)
    }
  }

  const store = openStoreFile(file)
  try {
    if (!store.postcode)
      return []
    const allUnits = (store.db.query('SELECT code FROM postcode').all() as Array<{ code: string }>)
      .map(r => String(r.code))
      .sort((a, b) => rank(a, seed) - rank(b, seed) || a.localeCompare(b))

    const rows: GoldenRow[] = []
    for (const rawCode of allUnits) {
      if (rows.length >= options.count)
        break
      const compact = compactPostcode(rawCode)
      // Match longest prefix in Tier 1 postcode areas (e.g. SW1A for SW1A2AA, EH2 for EH24YZ).
      let areaId: string | undefined
      for (let len = compact.length; len >= 2; len--) {
        const hit = areaByCode.get(compact.slice(0, len))
        if (hit) {
          areaId = hit
          break
        }
      }
      if (!areaId)
        continue
      const spaced = (country === 'GB' || country === 'CA' || country === 'IE') && compact.length >= 5
        ? `${compact.slice(0, -3)} ${compact.slice(-3)}`
        : compact
      rows.push({
        q: spaced.toLowerCase(),
        class: 'clean',
        country,
        expectId: encodeFeatureId({ kind: 'postcode', id: areaId, postcode: compact }),
      })
    }
    return rows
  }
  finally {
    store.close()
  }
}

/** `count` clean golden rows for `country` from the release in `dir`. */
export function sampleGoldenRows(dir: string, options: SampleOptions): GoldenRow[] {
  const mode = options.mode ?? 'address'
  if (mode === 'street')
    return sampleStreetGoldenRows(dir, options)
  if (mode === 'postcode')
    return samplePostcodeGoldenRows(dir, options)
  if (mode === 'street-and-postcode') {
    const streetTarget = Math.ceil(options.count / 2)
    const postcodeTarget = options.count - streetTarget
    const streets = sampleStreetGoldenRows(dir, { ...options, count: streetTarget })
    const postcodes = postcodeTarget > 0 ? samplePostcodeGoldenRows(dir, { ...options, count: postcodeTarget }) : []
    return [...streets, ...postcodes]
  }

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
