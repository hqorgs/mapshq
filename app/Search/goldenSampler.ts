/**
 * Golden rows sampled from a real release (#59, #43, #26): what people type,
 * each expecting its own stable feature id first. `mode` chooses the rows:
 *
 * - `address` (default): one full clean address per street with house
 *   numbers in Tier 2, on a street no other street of the country shares
 *   its name and locality with (two `Bay Street, Boston` clusters cannot both
 *   have their `1 Bay Street` first), with a house number the query reader
 *   reads back as written.
 * - `street`: a street's name and locality, expecting the street (a
 *   street-level country such as Great Britain, whose streets have no house
 *   numbers). Only a street no other street of the country shares that name
 *   and locality with: two clustered halves of one long road cannot both be
 *   first.
 * - `postcode`: unit postcodes in the Tier 2 store (#30), the code as written,
 *   expecting the unit under the area document the release serves. Suggest
 *   reads a unit postcode in every country when none is asked for, so these
 *   rows never ask for theirs.
 * - `street-and-postcode`: streets and unit postcodes, half each.
 * - `place`: a town or village and its region, expecting the place, for a
 *   country covered at place level only (Sweden). Only a place whose name no
 *   other one of the region has, as its name or as another of its names
 *   (`Kastélli` is also Kíssamos), and never a town and region that together
 *   are another's name (`Bendern, Gamprin` and Gamprin-Bendern). These rows always ask for their country:
 *   a village's name alone is often a bigger town's elsewhere.
 *
 * A street or address row asks for its country (`countries`, as a form for
 * one country does) only when the query alone would not be read as that
 * country: without it, an English street in Great Britain is read with the
 * default US profile, which no person in Great Britain is given (their
 * `CF-IPCountry` chooses).
 *
 * Sampling is deterministic for a release and seed: candidates are ordered by
 * a seeded hash and taken in that order, so the same release always yields
 * the same file and a rebuilt release with stable ids (#58) keeps most rows.
 * The release is streamed and only what sampling reads is kept: a country
 * has millions of streets.
 */

import type { GoldenRow } from './golden'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { encodeFeatureId } from './FeatureId'
import { foldText } from './normalize'
import { postcodeDisplay, readPostcode } from './postcodes'
import { buildHypotheses, selectProfiles } from './Query/hypotheses'
import { tokenize } from './Query/tokenize'
import { streamStreetDocuments } from './release'
import { decodeStreet } from './tier2/codec'
import { openStoreFile } from './tier2/reader'

export const GOLDEN_SAMPLE_MODES = ['address', 'street', 'postcode', 'street-and-postcode', 'place'] as const
export type GoldenSampleMode = typeof GOLDEN_SAMPLE_MODES[number]

export interface SampleOptions {
  country: string
  /** Rows wanted. */
  count: number
  seed?: number
  /** What to sample. Default `address`. */
  mode?: GoldenSampleMode
}

/** FNV-1a over the text and seed: a stable order that is not the id order. */
function rank(text: string, seed: number): number {
  let h = 0x811C9DC5 ^ seed
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

const seeded = <T>(items: T[], key: (item: T) => string, seed: number): T[] =>
  items.map(item => ({ item, k: key(item), r: rank(key(item), seed) }))
    .sort((a, b) => a.r - b.r || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    .map(x => x.item)

/** What sampling needs of a street or postcode area: kept small. */
interface SampledStreet { id: string, street: string, locality: string, addresses: number, key: string }
interface SampledPlace { id: string, name: string, region: string, key: string }
interface Release { streets: SampledStreet[], places: SampledPlace[], names: Map<string, number>, areas: Map<string, string> }

/** A name's words in any order. */
const wordsKey = (text: string): string => `words|${foldText(text).split(' ').sort().join(' ')}`

/** One streamed pass over the release's documents for `country`. */
async function readRelease(dir: string, country: string): Promise<Release> {
  const streets: SampledStreet[] = []
  const places: SampledPlace[] = []
  const names = new Map<string, number>()
  const areas = new Map<string, string>()
  for await (const doc of streamStreetDocuments(dir)) {
    if (doc.country !== country)
      continue
    if (doc.kind === 'postcode') {
      areas.set(doc.name.replace(/[^a-z0-9]/gi, '').toLowerCase(), doc.id)
    }
    else if (doc.kind === 'place' && doc.display?.street) {
      const region = doc.display.region ?? ''
      const keyOf = (name: string): string => `place|${foldText(name)}|${foldText(region)}`
      const key = keyOf(doc.display.street)
      const known = [doc.display.street, doc.name, ...(doc.name_alt ?? [])]
      for (const name of new Set([...known.map(keyOf), ...known.filter(n => n.includes(' ')).map(wordsKey)]))
        names.set(name, (names.get(name) ?? 0) + 1)
      places.push({ id: doc.id, name: doc.display.street, region, key })
    }
    else if ((doc.kind ?? 'street') === 'street' && doc.display?.street) {
      const locality = doc.display.locality ?? ''
      const key = `${foldText(doc.display.street)}|${foldText(locality)}`
      names.set(key, (names.get(key) ?? 0) + 1)
      streets.push({ id: doc.id, street: doc.display.street, locality, addresses: doc.addresses ?? 0, key })
    }
  }
  return { streets, places, names, areas }
}

/** The row as sampled, asking for its country when the query alone is read as another. */
function inCountry(row: GoldenRow): GoldenRow {
  const readsAs = selectProfiles(tokenize(row.q)).map(c => c.profile.code)
  return readsAs.includes(row.country) ? row : { ...row, countries: [row.country] }
}

/** The house number written without spaces or case: `11 HF` and `11hf` alike. */
const compactNumber = (n: string): string => foldText(n).replace(/\s+/g, '')

/**
 * Whether the query, read as a person's query is, finds the house number the
 * row expects. A number the query reader cannot read back (`11 HF` in Boston's
 * data, read as `11` and the word `hf`) is not one people type, and a row
 * expecting it measures the source's spelling rather than search.
 */
function readsBackNumber(row: GoldenRow, houseNumber: string): boolean {
  const want = compactNumber(houseNumber)
  return buildHypotheses(row.q, { countries: row.countries ?? [row.country] })
    .some(h => h.houseNumber !== undefined && compactNumber(`${h.houseNumber.number}${h.houseNumber.suffix}`) === want)
}

function storeFile(dir: string, country: string): string {
  const file = join(dir, `addr-${country.toLowerCase()}.sqlite`)
  if (!existsSync(file))
    throw new Error(`no Tier 2 store for ${country} in ${dir}`)
  return file
}

function addressRows(dir: string, country: string, release: Release, count: number, seed: number): GoldenRow[] {
  const store = openStoreFile(storeFile(dir, country))
  try {
    const rows: GoldenRow[] = []
    for (const doc of seeded(release.streets.filter(s => s.addresses > 0), s => s.id, seed)) {
      if (rows.length >= count)
        break
      const hit = store.street.get(BigInt(doc.id)) as { hn: Uint8Array } | null
      if (!hit)
        continue
      if (release.names.get(doc.key) !== 1)
        continue
      const entries = decodeStreet(hit.hn, store.sources).entries.filter(e => e.isAddress && !e.range && e.houseNumber)
      if (!entries.length)
        continue
      const start = rank(`${doc.id}#`, seed) % entries.length
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[(start + i) % entries.length]!
        // Where a house has two numbers (#241), half the rows ask as people do, by the street number.
        const byStreetNumber = `${entry.number}${entry.suffix}`
        const typed = entry.registry !== undefined && rank(doc.id, seed) % 2 === 0
          && entries.filter(e => `${e.number}${e.suffix}` === byStreetNumber).length === 1
          ? byStreetNumber
          : entry.houseNumber!
        const row = inCountry({
          q: `${typed} ${doc.street}${doc.locality ? ` ${doc.locality}` : ''}`.toLowerCase(),
          class: 'clean',
          country,
          expectId: encodeFeatureId({ kind: 'address', id: doc.id, number: entry.houseNumber! }),
        })
        if (!readsBackNumber(row, typed))
          continue
        rows.push(row)
        break
      }
    }
    return rows
  }
  finally {
    store.close()
  }
}

function streetRows(country: string, release: Release, count: number, seed: number): GoldenRow[] {
  const rows: GoldenRow[] = []
  for (const doc of seeded(release.streets, s => s.id, seed)) {
    if (rows.length >= count)
      break
    if (release.names.get(doc.key) !== 1)
      continue
    rows.push(inCountry({
      q: `${doc.street}${doc.locality ? ` ${doc.locality}` : ''}`.toLowerCase(),
      class: 'clean',
      country,
      expectId: encodeFeatureId({ kind: 'street', id: doc.id }),
    }))
  }
  return rows
}

function postcodeRows(dir: string, country: string, release: Release, count: number, seed: number): GoldenRow[] {
  const store = openStoreFile(storeFile(dir, country))
  try {
    if (!store.postcode)
      return []
    const codes = (store.db.query('SELECT code FROM postcode').all() as Array<{ code: string }>).map(r => String(r.code))
    const rows: GoldenRow[] = []
    for (const code of seeded(codes, c => c, seed)) {
      if (rows.length >= count)
        break
      const input = readPostcode(country, code)
      // Only a unit under an area this release serves: the unit's id names it.
      const area = input?.unit ? release.areas.get(input.area) : undefined
      if (!input || !area)
        continue
      rows.push({
        q: postcodeDisplay(country, input.code).toLowerCase(),
        class: 'clean',
        country,
        expectId: encodeFeatureId({ kind: 'postcode', id: area, postcode: input.code.toUpperCase() }),
      })
    }
    return rows
  }
  finally {
    store.close()
  }
}

function placeRows(country: string, release: Release, count: number, seed: number): GoldenRow[] {
  const only = (p: SampledPlace): boolean => release.names.get(p.key) === 1 && !(p.region && release.names.has(wordsKey(`${p.name} ${p.region}`)))
  return seeded(release.places.filter(only), p => p.id, seed)
    .slice(0, count)
    .map(place => ({
      q: `${place.name}${place.region ? ` ${place.region}` : ''}`.toLowerCase(),
      class: 'clean',
      country,
      countries: [country],
      expectId: encodeFeatureId({ kind: 'place', id: place.id }),
    }))
}

/** `count` clean golden rows for `country` from the release in `dir`. */
export async function sampleGoldenRows(dir: string, options: SampleOptions): Promise<GoldenRow[]> {
  const country = options.country.toUpperCase()
  const seed = options.seed ?? 1
  const mode = options.mode ?? 'address'
  if (!GOLDEN_SAMPLE_MODES.includes(mode))
    throw new Error(`unknown golden sample mode ${mode}`)
  // A country covered at place level has no address store.
  if (mode !== 'place')
    storeFile(dir, country)
  const release = await readRelease(dir, country)
  if (mode === 'place')
    return placeRows(country, release, options.count, seed)
  if (mode === 'address')
    return addressRows(dir, country, release, options.count, seed)
  if (mode === 'street')
    return streetRows(country, release, options.count, seed)
  if (mode === 'postcode')
    return postcodeRows(dir, country, release, options.count, seed)
  const streets = streetRows(country, release, Math.ceil(options.count / 2), seed)
  return [...streets, ...postcodeRows(dir, country, release, options.count - streets.length, seed)]
}
