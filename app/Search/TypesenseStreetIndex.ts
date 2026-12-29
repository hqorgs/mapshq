/**
 * Tier 1 on Typesense (#46): `StreetIndex` over the framework's search driver.
 *
 * Every Typesense call goes through `useSearchEngine()` (multi-search,
 * streamed import, collections, health); nothing here talks HTTP itself.
 *
 * - **One request per keystroke.** All hypotheses of a query go out as one
 *   multi-search, one search per hypothesis.
 * - **Releases are collections.** Release `r` lives in `streets_<r>`.
 *   `activate` makes it the one `search` reads; the API addresses it by the
 *   release the pointer names (#41), so Tier 1 and Tier 2 always answer from
 *   the same release.
 * - **Ranking is the contract's.** Typesense sorts by text-match bucket, then
 *   distance (with a proximity point), then importance, as `compareHits` does.
 *   `textScore` is each hit's text match relative to the best in its list,
 *   and `typos` is counted with the same token rules as the memory engine.
 * - Parameters come from `config.mapshq.typesense`.
 */

import type { SearchCollectionSchema, SearchEngineDriver, SearchEngineMultiSearchQuery, SearchEngineMultiSearchResult, SearchEngineSearchParams } from '@stacksjs/types'
import type { ImportResult, IndexHealth, IndexStats, NearestQuery, SearchOptions, StreetDocument, StreetField, StreetHit, StreetHypothesis, StreetIndex, StreetKind } from './StreetIndex'
import { LruCacheStore } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { useSearchEngine } from '@stacksjs/search-engine'
import { COMMON_WORDS, leastKept } from './commonWords'
import { KeptAnswers } from './KeptAnswers'
import { tokenize, tokenMatch, typoBudget } from './MemoryStreetIndex'
import { foldText } from './normalize'
import { PROFILE_COUNTRIES, PROFILES } from './profiles'
import { compareHits, haversineMeters, IndexBusyError, IndexTimeoutError, IndexUnavailableError, isInTown, MIN_SHORT_TYPO_LETTERS, ownTowns, STREET_FIELDS, STREET_KINDS } from './StreetIndex'

/** 0.5° (~55 km) grid cell id packed into a positive int32: `(latIdx << 10) | lngIdx`. */
const CELL_SCALE = 2
const LAT_CELLS = 180 * CELL_SCALE
const LNG_CELLS = 360 * CELL_SCALE

export function geoCell(lat: number, lng: number): number {
  const latIdx = Math.max(0, Math.min(LAT_CELLS - 1, Math.floor((lat + 90) * CELL_SCALE)))
  const normLng = (((lng + 180) % 360) + 360) % 360
  const lngIdx = Math.min(LNG_CELLS - 1, Math.floor(normLng * CELL_SCALE))
  return (latIdx << 10) | lngIdx
}

/**
 * A town of a country, by its folded name, as a positive int32: a number
 * filters in a few bytes a street, a string in many. Two towns may share one,
 * so hits are checked by name. The country is part of it because a filter of
 * its own beside the town's takes the engine 80 to 500 ms (#343).
 */
export function townKey(country: string, town: string): number {
  return Bun.hash.xxHash32(`${country}|${town}`) & 0x7FFFFFFF
}

/** 3×3 neighborhood of 0.5° cells (~165 km span) for quantized proximity search. */
export function proximityCells(lat: number, lng: number): number[] {
  const latIdx = Math.max(0, Math.min(LAT_CELLS - 1, Math.floor((lat + 90) * CELL_SCALE)))
  const lngIdx = Math.min(LNG_CELLS - 1, Math.floor(((((lng + 180) % 360) + 360) % 360) * CELL_SCALE))
  const out: number[] = []
  for (let dLat = -1; dLat <= 1; dLat++) {
    const la = latIdx + dLat
    if (la < 0 || la >= LAT_CELLS) continue
    const row = la << 10
    for (let dLng = -1; dLng <= 1; dLng++) {
      const lo = ((lngIdx + dLng) % LNG_CELLS + LNG_CELLS) % LNG_CELLS
      out.push(row | lo)
    }
  }
  return out
}

/** How far beside a point its nearest streets are looked for, in degrees: 11 km north and south. */
const BESIDE = 0.1

/** The cell of a point, and those next to it that it lies within `BESIDE` of: one to four. */
export function cellsBeside({ lat, lng }: { lat: number, lng: number }): number[] {
  return [...new Set([-BESIDE, BESIDE].flatMap(dLat => [-BESIDE, BESIDE].map(dLng => geoCell(lat + dLat, lng + dLng))))]
}

/** Above this many cells a bbox is left to the caller's exact filter rather than sent to the engine. */
const MAX_BBOX_CELLS = 512

/**
 * The 0.5° cells a `[west, south, east, north]` box overlaps, across the
 * antimeridian when west > east; undefined when the box is too large to be
 * worth an engine filter (the caller still filters hits exactly).
 */
export function cellsInBbox(bbox: readonly [number, number, number, number]): number[] | undefined {
  const [w, south, e, n] = bbox
  const minLat = Math.max(0, Math.floor((Math.min(south, n) + 90) * CELL_SCALE))
  const maxLat = Math.min(LAT_CELLS - 1, Math.floor((Math.max(south, n) + 90) * CELL_SCALE))
  const lngIdx = (lng: number): number => Math.min(LNG_CELLS - 1, Math.floor(((((lng + 180) % 360) + 360) % 360) * CELL_SCALE))
  const west = lngIdx(w)
  const east = lngIdx(e)
  const wraps = w > e
  const width = wraps ? LNG_CELLS - west + east + 1 : east - west + 1
  if (width * (maxLat - minLat + 1) > MAX_BBOX_CELLS)
    return undefined
  const out: number[] = []
  for (let la = minLat; la <= maxLat; la++) {
    for (let i = 0; i < width; i++)
      out.push((la << 10) | ((west + i) % LNG_CELLS))
  }
  return out
}

/** True when every requested kind has an indexed Typesense `geopoint` (places, postcodes and points of interest, not streets). */
const usesIndexedLocation = (kinds?: readonly StreetKind[]): boolean =>
  Boolean(kinds?.length && !kinds.includes('street'))

/**
 * The collection schema (#45, #221): searchable text pre-folded by the shared
 * normalizer; display fields and street coordinates stored unindexed.
 * `town` holds a street's own towns (`ownTowns`, `townKey`), to look for a
 * street in the town that was typed (#273). Neither `cell` nor `town` is ever sorted by, and
 * without its sort index `cell` takes 20 bytes a street less, `town` 4 more.
 * `location` is only indexed for non-street documents (places, postcodes and
 * points of interest), saving
 * ~61 B/street (~1.1 GB net across 20M streets) while `cell` supports coarse
 * proximity filtering.
 */
export const STREET_COLLECTION_SCHEMA: SearchCollectionSchema = {
  fields: [
    { name: 'kind', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'name_alt', type: 'string[]', optional: true },
    { name: 'locality', type: 'string[]', optional: true },
    { name: 'region', type: 'string[]', optional: true },
    { name: 'postcodes', type: 'string[]', optional: true },
    { name: 'country', type: 'string' },
    { name: 'location', type: 'geopoint', optional: true },
    { name: 'cell', type: 'int32', sort: false, optional: true },
    { name: 'town', type: 'int32[]', sort: false, optional: true },
    { name: 'lat', type: 'float', index: false, optional: true },
    { name: 'lng', type: 'float', index: false, optional: true },
    { name: 'importance', type: 'int32' },
    { name: 'd_name', type: 'string', index: false, optional: true },
    { name: 'd_street', type: 'string', index: false, optional: true },
    { name: 'd_locality', type: 'string', index: false, optional: true },
    { name: 'd_region', type: 'string', index: false, optional: true },
    { name: 'd_district', type: 'string', index: false, optional: true },
    { name: 'd_postcode', type: 'string', index: false, optional: true },
    { name: 'd_localities', type: 'string[]', index: false, optional: true },
    { name: 'd_names', type: 'string', index: false, optional: true },
    { name: 'bbox', type: 'float[]', index: false, optional: true },
    { name: 'n_addr', type: 'int32', index: false, optional: true },
    { name: 'source', type: 'string', index: false, optional: true },
    // Points of interest (#145): Overture's category is stored, the public categories filter (`categories=`, category search, #151); neither is searched as text.
    { name: 'category', type: 'string', index: false, optional: true },
    { name: 'categories', type: 'string[]', optional: true },
    { name: 'd_number', type: 'string', index: false, optional: true },
  ],
  defaultSortingField: 'importance',
  tokenSeparators: ['-', '/', '\'', '.', ','],
}

/** Engine order of the searchable fields, matching `query_by_weights`. */
const QUERY_FIELDS: readonly StreetField[] = ['name', 'name_alt', 'locality', 'postcodes', 'region']

const COLLECTION_PREFIX = 'streets_'

/** How long creating or dropping a whole release may take. Nobody is waiting at a search box for it. */
const UPKEEP_TIMEOUT_MS = 600_000
/** How often a drop the engine is still working on is looked at. */
const DROP_POLL_MS = 1_000

const ESCAPE: Record<string, string> = { '_': '_u', '.': '_d', '-': '_h' }
const UNESCAPE: Record<string, string> = { u: '_', d: '.', h: '-' }

/**
 * The collection holding `release`: the id with `_`, `.` and `-` escaped
 * (`2026-11-18.0` → `streets_2026_h11_h18_d0`), so the release can be read
 * back from the name. Folding them all to `_` lost the id: `stats()` then
 * listed releases that never matched the pointer's, and pruning dropped the
 * live release on production (#41).
 */
export function collectionName(release: string): string {
  if (!/^[\w.-]{1,100}$/.test(release))
    throw new Error(`not a release id: ${release}`)
  return `${COLLECTION_PREFIX}${release.replace(/[_.-]/g, c => ESCAPE[c]!)}`
}

/** The release a collection holds, or null for a name `collectionName` did not write. */
export function releaseOfCollection(name: string): string | null {
  if (!name.startsWith(COLLECTION_PREFIX))
    return null
  const body = name.slice(COLLECTION_PREFIX.length)
  let out = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!
    if (c !== '_') {
      out += c
      continue
    }
    const plain = UNESCAPE[body[i + 1] ?? '']
    if (!plain)
      return null
    out += plain
    i++
  }
  return out && collectionName(out) === name ? out : null
}

/**
 * A collection named before ids were escaped (`streets_2026_11_18_0`): listed
 * by `stats()` under its name after the prefix, which no pointer names, so
 * pruning drops it; `drop()` finds it by that name.
 */
function legacyCollection(release: string): string {
  return `${COLLECTION_PREFIX}${release}`
}

/** A document as stored in Typesense (also what `bench:poi` imports, so it measures the stored shape). */
export function toEngine(doc: StreetDocument): Record<string, unknown> {
  const isStreet = doc.kind === 'street'
  return {
    id: doc.id,
    kind: doc.kind,
    name: doc.name,
    ...(doc.name_alt?.length ? { name_alt: doc.name_alt } : {}),
    ...(doc.locality?.length ? { locality: doc.locality } : {}),
    ...(doc.region?.length ? { region: doc.region } : {}),
    ...(doc.postcodes?.length ? { postcodes: doc.postcodes } : {}),
    country: doc.country,
    ...(isStreet
      ? { lat: doc.location.lat, lng: doc.location.lng }
      : { location: [doc.location.lat, doc.location.lng] }),
    cell: geoCell(doc.location.lat, doc.location.lng),
    ...(isStreet && doc.locality?.length ? { town: ownTowns(doc).map(town => townKey(doc.country, town)) } : {}),
    importance: doc.importance,
    ...(doc.display?.name !== undefined ? { d_name: doc.display.name } : {}),
    ...(doc.display?.number !== undefined ? { d_number: doc.display.number } : {}),
    ...(doc.display?.street !== undefined ? { d_street: doc.display.street } : {}),
    ...(doc.display?.locality !== undefined ? { d_locality: doc.display.locality } : {}),
    ...(doc.display?.region !== undefined ? { d_region: doc.display.region } : {}),
    ...(doc.display?.district ? { d_district: doc.display.district } : {}),
    ...(doc.display?.postcode !== undefined ? { d_postcode: doc.display.postcode } : {}),
    ...(doc.display?.localities?.length ? { d_localities: doc.display.localities } : {}),
    ...(doc.display?.names && Object.keys(doc.display.names).length ? { d_names: JSON.stringify(doc.display.names) } : {}),
    ...(doc.bbox ? { bbox: doc.bbox } : {}),
    ...(doc.addresses !== undefined ? { n_addr: doc.addresses } : {}),
    ...(doc.source ? { source: doc.source } : {}),
    ...(doc.category ? { category: doc.category } : {}),
    ...(doc.categories?.length ? { categories: doc.categories } : {}),
  }
}

/** A Typesense document back as the engine-neutral document. */
function fromEngine(raw: Record<string, any>): StreetDocument {
  const location = Array.isArray(raw.location)
    ? { lat: Number(raw.location[0]), lng: Number(raw.location[1]) }
    : { lat: Number(raw.lat), lng: Number(raw.lng) }
  const doc: StreetDocument = {
    id: String(raw.id),
    kind: raw.kind as StreetKind,
    name: raw.name,
    locality: raw.locality ?? [],
    country: raw.country,
    location,
    importance: Number(raw.importance),
  }
  if (raw.name_alt?.length) doc.name_alt = raw.name_alt
  if (raw.region?.length) doc.region = raw.region
  if (raw.postcodes?.length) doc.postcodes = raw.postcodes
  if (raw.d_name !== undefined || raw.d_number !== undefined || raw.d_street !== undefined || raw.d_locality !== undefined || raw.d_region !== undefined || raw.d_postcode !== undefined || raw.d_localities?.length || raw.d_names !== undefined) {
    const display: NonNullable<StreetDocument['display']> = {}
    if (raw.d_name !== undefined) display.name = raw.d_name
    if (raw.d_number !== undefined) display.number = raw.d_number
    if (raw.d_street !== undefined) display.street = raw.d_street
    if (raw.d_locality !== undefined) display.locality = raw.d_locality
    if (raw.d_region !== undefined) display.region = raw.d_region
    if (raw.d_district) display.district = raw.d_district
    if (raw.d_postcode !== undefined) display.postcode = raw.d_postcode
    if (raw.d_localities?.length) display.localities = raw.d_localities
    if (typeof raw.d_names === 'string' && raw.d_names) {
      try {
        display.names = JSON.parse(raw.d_names) as Record<string, { street?: string, locality?: string }>
      }
      catch {}
    }
    else if (raw.d_names && typeof raw.d_names === 'object') {
      display.names = raw.d_names as Record<string, { street?: string, locality?: string }>
    }
    doc.display = display
  }
  if (raw.bbox) doc.bbox = raw.bbox
  if (raw.n_addr !== undefined) doc.addresses = Number(raw.n_addr)
  if (raw.source) doc.source = raw.source
  if (raw.category) doc.category = raw.category
  if (raw.categories?.length) doc.categories = raw.categories
  return doc
}

/** How many documents a search matched; none for a failed one. */
function totalHits(result: SearchEngineMultiSearchResult | undefined): number {
  return result && !result.error ? (result.estimatedTotalHits ?? 0) : 0
}

/** Countries whose towns are asked for in one request (`largestTowns`). */
const TOWN_COUNTRIES_AT_ONCE = 10

/** The fields whose words the last token may begin: all but `region` (ADR 0001). */
const PREFIX_FIELDS = ['name', 'name_alt', 'locality', 'postcodes'] as const

/**
 * For a search of the words before a half-typed one. By default Typesense puts
 * the names that are those words and nothing else first: 50 streets called just
 * `Elm`, and no `Elm Street`, on the page for `elm st` (#343).
 */
const NOT_EXACT = { prioritize_exact_match: false } as const

/**
 * What tells searches apart that found something, by default as typed: other
 * spellings and fewer words are tried only where nothing is found.
 */
const foundBy = (search: SearchEngineMultiSearchQuery, asTyped = true): string => JSON.stringify({ ...search, ...(asTyped ? { num_typos: 0 } : {}), drop_tokens_threshold: 0 })

/** Whether a street has every word as typed, the last one perhaps begun. Misspelt ones are the engine's to find. */
const isWhole = (hit: StreetHit): boolean => isNear(hit) && !hit.typos

/** The same, with the typos a search allows. */
const isNear = (hit: StreetHit): boolean => !hit.droppedTokens && hit.matchedFields !== undefined

/**
 * The streets with the name typed (`allNamed`), or with all words but the last
 * (`allWith`), and whether they are spelled otherwise. With `none`, no street
 * has the last word as well, and `pages` is what is left without it.
 */
interface Named { pages: SearchEngineMultiSearchResult[], misspelt: boolean, none?: boolean }

/** A page of names around the point that has not all of them (`namesFirst`): how it was asked for, and which names answer. */
interface NearCut { search: SearchEngineMultiSearchQuery, isWanted: (document: StreetDocument) => boolean }

/** Most pages read to know every street with the words typed (`allNamed`). */
const MAX_NAMED_PAGES = 20

/** The same before a lone letter (`allWith`), which the search as typed looks for in 100 to 150 ms. */
const MAX_LETTER_PAGES = 5

/** Pages that take the engine no longer than the first: it keeps the 250 best as it goes. */
const MAX_QUICK_PAGES = 5

/** Streets nearest the point that join the most important ones around it (#452). */
const NEAREST = 10

/** How long the engine takes for so many pages, going by the first: four times as long for each past those. */
const readingMs = (first: { processingTimeMs: number }, pages: number): number =>
  first.processingTimeMs * (Math.min(pages, MAX_QUICK_PAGES) + 4 * Math.max(0, pages - MAX_QUICK_PAGES))

/**
 * Countries of up to 30,000 streets (docs/benchmarks/b0.md). Gathering them all
 * takes no time, and walking through every word of the index that begins as
 * typed for the few that are there takes 200 to 800 ms (#343).
 */
const SMALL_COUNTRIES: ReadonlySet<string> = new Set(['CY', 'EE', 'FO', 'GL', 'IS', 'LI', 'LU', 'LV', 'MT', 'SI', 'SK'])

/** An answer of the engine as it is kept (`costly`), and back. */
const pack = (answer: SearchEngineMultiSearchResult): Uint8Array => Bun.zstdCompressSync(JSON.stringify(answer))
const unpack = (kept: Uint8Array | undefined): SearchEngineMultiSearchResult | undefined => kept && JSON.parse(new TextDecoder().decode(Bun.zstdDecompressSync(kept)))

/** How often new answers are written to disk (`rememberIn`). */
const FLUSH_MS = 5_000

/** Pages of streets read near the point for a query of only common words (`nearFirst`). */
const NEAR_PAGES = 2

/**
 * For a search near a point or in a country whose words every street has. By
 * default Typesense checks the filter street by street as it walks through those with the words
 * (`enable-lazy-filter`, config/cloud.ts), which is quick for a rare word and
 * takes a second for `rue`: longer than without a filter. Gathering the cells'
 * streets first takes a quarter of that or less (#343).
 */
const FILTER_FIRST = { enable_lazy_filter: false } as const

/** The most important first, streets before anything else: near Paris the first page would be its suburbs. */
const STREETS_FIRST = `_eval(kind:=[${STREET_KINDS.filter(kind => kind !== 'street').join(',')}]):asc,importance:desc`

/** Most towns that join the streets of a query that ends in two letters (`townsPage`). */
const MAX_TOWNS_BEGUN = 5

/**
 * Whether the last word is looked for in the region too, where only a whole
 * word counts: `main st pa` is typed out in Pennsylvania. Not by a search of
 * names alone, nor for one letter, which is no region's code.
 */
const mayBeRegion = (word: string, fields: readonly string[]): boolean => word.length > 1 && fields.includes('locality')

/**
 * Whether a word of `fields` begins with `letter`, as Typesense matches a
 * one-letter prefix there. Not one of the words `typed` before it: for
 * `rue de r` the engine is content with the `rue` of any street.
 */
function startsAWord(doc: StreetDocument, fields: readonly (typeof PREFIX_FIELDS)[number][], letter: string, typed: readonly string[] = []): boolean {
  const used = typed.filter(word => word.startsWith(letter))
  for (const field of fields) {
    const value = doc[field]
    for (const text of Array.isArray(value) ? value : value ? [value] : []) {
      const begun = tokenize(foldText(String(text))).filter(word => word.startsWith(letter))
      if (used.reduce((left, word) => left - Number(begun.includes(word)), begun.length) > 0)
        return true
    }
  }
  return mayBeRegion(letter, fields) && !!doc.region?.some(region => region.split(' ').includes(letter))
}

/**
 * The letter a query ends in after whole words, when it is typed as a prefix
 * (#6): `hopeman c` ends in `c`. Or two of them after a word that tells streets
 * apart (`avenue franklin ro`), which the engine looks for as long as for one,
 * unless they are a word themselves (`main st`, #343). Not for a lone letter, which has no words to
 * search instead. `foldText` leaves only a to z and digits, in any script.
 */
export function letterHint(tokens: readonly string[], prefix: boolean): string | undefined {
  const last = tokens[tokens.length - 1]
  if (!prefix || tokens.length < 2 || last === undefined) return undefined
  const two = /^[a-z]{2}$/.test(last) && !COMMON_WORDS.has(last) && tokens.slice(0, -1).some(word => !COMMON_WORDS.has(word))
  return two || /^[a-z0-9]$/.test(last) ? last : undefined
}

/**
 * The letter or two a query ends in after whole words (`elm st`), when the
 * names with those words may answer it (`namesFirst`). Not after `st` alone:
 * every street has that word, and a page of it takes a second.
 */
export function begunWord(tokens: readonly string[], prefix: boolean): string | undefined {
  const last = tokens[tokens.length - 1]
  const words = tokens.slice(0, -1)
  return prefix && last !== undefined && /^[a-z]{1,2}$/.test(last) && words.some(word => word !== 'st')
    ? last
    : undefined
}

/** Of `COMMON_WORDS`, the types and the words between: a type and its articles are in more names than any other word (`rue de la`). */
const TYPES_AND_ARTICLES: ReadonlySet<string> = new Set(PROFILES.flatMap(profile => [
  ...profile.streetTypes,
  ...profile.optionalWords.between,
  ...profile.optionalWords.articles,
].flat()).map(foldText))

/**
 * What a query of nothing but such words asks for (`nearFirst`): the names with
 * all of `words`, and a word that begins with `start` where the last one is a
 * letter or two (`rue de`, `via r`). Undefined for any other query, and for a
 * last word of two letters alone, which may become any other (`de`).
 */
export function onlyCommon(tokens: readonly string[], prefix: boolean): { words: string[], start?: string } | undefined {
  const last = tokens[tokens.length - 1]
  const begun = prefix && tokens.length > 1 && /^[a-z]{1,2}$/.test(last!)
  const words = begun ? tokens.slice(0, -1) : [...tokens]
  if (!words.length || !words.every(word => COMMON_WORDS.has(word)) || (!begun && last!.length < 3))
    return undefined
  return begun ? { words, start: last } : { words }
}

/** The words of a street's type (`rue`, `st`, `strasse`), in any country's writing. */
const STREET_TYPE_WORDS: ReadonlySet<string> = new Set(PROFILES.flatMap(profile => [...profile.streetTypes].flat()).map(foldText))

/**
 * Common words (`COMMON_WORDS`, where `goesOn` is off) that never close a
 * street's own name (`avenue charles de`, `rue jean de la`, `calle virgen del`):
 * reading them in `allNamed` can never settle the query and wastes 1 to 20 rounds.
 */
const NON_CLOSING_COMMON: ReadonlySet<string> = new Set([
  ...PROFILES.flatMap(profile => [...profile.optionalWords.between, ...profile.optionalWords.articles])
    .map(foldText)
    .filter(word => word.length > 1 && word !== 'as' && word !== 'os' && word !== 'dos'),
  'saint', 'sainte', 'sankt', 'santa', 'santo', 'sint', 'sta', 'ste', 'sto',
])

/** Leading Romance street types after which a trailing `st` is always `Saint`, never English `Street`. */
const OPENING_ROMANCE_TYPES: ReadonlySet<string> = new Set([
  'rue', 'impasse', 'chemin', 'quai', 'allee',
  'calle', 'avenida', 'paseo', 'carretera', 'carrer', 'passeig',
  'via', 'viale', 'piazza', 'corso', 'vicolo',
  'rua', 'praca', 'travessa',
])

/**
 * The words before the last one, where they may be a street's whole name
 * (`allNamed`): a type, a word that tells it from others, and two letters or
 * more of what follows. Without a type a town may come first (`wien ma`),
 * except in four words or more (`cote du beaver hall`).
 */
export function wholeName(tokens: readonly string[], prefix: boolean): string[] | undefined {
  const words = tokens.slice(0, -1)
  if (!prefix || words.length < 2 || tokens.at(-1)!.length < 2) return undefined
  const tail = words.at(-1)!
  if (NON_CLOSING_COMMON.has(tail) || (tail === 'st' && OPENING_ROMANCE_TYPES.has(words[0]!)))
    return undefined
  return (words.length >= 4 || words.some(word => STREET_TYPE_WORDS.has(word))) && words.some(word => !COMMON_WORDS.has(word))
    ? words
    : undefined
}

/** What a reading looks for beside its words: two that share it are spellings of one another. */
const readingOf = (h: StreetHypothesis): string => JSON.stringify([tokenize(h.text).at(-1), h.countries, h.kinds, h.proximity, h.bbox])

/** The words of each name a street has. */
const namesOf = (document: StreetDocument): string[][] => [document.name, ...(document.name_alt ?? [])].map(own => tokenize(foldText(own)))

/** Whether the name of a street goes on after `words` with the word begun: Docteur-Penfield for `docteur pe`. Not after a type or `st`, which may begin a town (`rue principale st an`). */
const goesOn = ({ document }: StreetHit, words: readonly string[], begun: string): boolean =>
  !COMMON_WORDS.has(words.at(-1)!) && namesOf(document).some(called => ` ${called.join(' ')}`.includes(` ${words.join(' ')} ${begun}`))

/** Whether a street is called what was typed, and the last word begins its type: Camden Street for `camden st`. */
const isNamedWithType = ({ document }: StreetHit, tokens: readonly string[], misspelt = false): boolean => namesOf(document).some((called) => {
  const type = called.at(-1)!
  return called.length === tokens.length && type.startsWith(tokens.at(-1)!) && STREET_TYPE_WORDS.has(type) && (misspelt || called.slice(0, -1).every((word, i) => word === tokens[i]))
})

/**
 * The search without its last word, then its last two, down to what
 * `leastKept` leaves: what the engine does with `drop_tokens_threshold`, but
 * for the end. With the filters left out so far, for the first with a hit is
 * the answer. The words left are whole.
 */
function withoutLast(search: SearchEngineMultiSearchQuery, h: StreetHypothesis, tokens: readonly string[], leftOut: ReadonlyArray<'country' | 'kind'>): SearchEngineMultiSearchQuery[] {
  const asked = { country: h.countries ?? [], kind: h.kinds ?? [] }
  const filter = leftOut.reduce((by, field) => and(by, listFilter(field, asked[field])), search.filter_by as string)
  return Array.from({ length: Math.max(0, tokens.length - leastKept(tokens)) }, (_, dropped) =>
    ({ ...search, q: tokens.slice(0, tokens.length - 1 - dropped).join(' '), prefix: 'false', filter_by: filter }))
}

/** Whether each of `tokens` is in the names of a large share of all streets: a common word, or while typing the first letter or two of any. */
const everyStreetHas = (tokens: readonly string[], prefix: boolean): boolean => tokens.length > 0
  && tokens.every((word, i) => COMMON_WORDS.has(word) || (prefix && i === tokens.length - 1 && word.length <= 2))

/** Typesense's filter for documents with a word starting with `start` in one of `fields`, or in the region of that name: what `startsAWord` checks. */
export function prefixFilter(start: string, fields: readonly string[]): string {
  return `(${[...fields.map(f => `${f}: ${start}*`), ...(mayBeRegion(start, fields) ? [`region: ${start}`] : [])].join(' || ')})`
}

/** The name fields a hypothesis searches. */
const nameFields = (h: StreetHypothesis): Array<'name' | 'name_alt'> => (['name', 'name_alt'] as const).filter(f => !h.fields || h.fields.includes(f))

/** The cells round a hypothesis's point, within its box; none when its kinds have an indexed location. */
const cellsNear = (h: StreetHypothesis, boxCells: readonly number[] | undefined): number[] => h.proximity && !usesIndexedLocation(h.kinds)
  ? proximityCells(h.proximity.lat, h.proximity.lng).filter(c => !boxCells || boxCells.includes(c))
  : []

const and = (filter: unknown, more: string): string => filter ? `${filter} && ${more}` : more

const listFilter = (field: string, values: readonly string[]): string => `${field}:=[${values.map(v => `\`${v}\``).join(',')}]`

/**
 * Whether Typesense found `document` by dropping `dropped` words from the
 * left of `tokens`: it has the words that leaves (the last still a prefix
 * while typing) and not the words dropping as many from the right leaves.
 */
export function isLeftDropped(document: StreetDocument, tokens: readonly string[], dropped: number, fields: readonly StreetField[], prefix: boolean): boolean {
  if (dropped <= 0 || dropped >= tokens.length)
    return false
  if (tokenMatch(document, tokens.slice(0, tokens.length - dropped), fields, false))
    return false
  return tokenMatch(document, tokens.slice(dropped), fields, prefix) !== null
}

export class TypesenseStreetIndex implements StreetIndex {
  readonly engine = 'typesense'
  readonly streetsByDistance = false
  private active: string | null
  private consecutiveFailures = 0
  private townsIn: { collection: string, kept: boolean } | undefined
  private circuitOpenUntil = 0
  /**
   * The answers that took the engine long (`costlyMs`). It keeps the 1,000 it
   * gave last, a few seconds of traffic, so the `calle` everyone in Spain types
   * first would cost it 350 ms again and again. The release is in the key.
   * Compressed: fifty streets are 25 KB of JSON and a tenth of that packed, and
   * unpacking them takes a fraction of a millisecond.
   */
  private readonly costly = new LruCacheStore({ maxKeys: config.mapshq.typesense.costlyEntries, maxBytes: config.mapshq.typesense.costlyBytes, sizeOf: value => (value as Uint8Array).byteLength, useClones: false })
  /** The same on disk, for the next version (`rememberIn`). */
  private onDisk?: { kept: KeptAnswers, timer: Timer }
  /** Calls Typesense is working on, answered or not: see `acquire`. */
  private inFlight = 0
  private readonly waiting: Array<() => void> = []
  private static readonly CIRCUIT_THRESHOLD = 5
  private static readonly CIRCUIT_OPEN_MS = 5_000

  constructor(private readonly driver: SearchEngineDriver = useSearchEngine(), options: { release?: string | null } = {}) {
    this.active = options.release ?? null
  }

  /**
   * Begins with the answers a process before this one kept in `file`, and
   * keeps its own there. Returns how many it found.
   */
  async rememberIn(file: string): Promise<number> {
    const { costlyEntries, costlyBytes, costlyMaxAgeMs } = this.settings
    const kept = new KeptAnswers(file, { maxEntries: costlyEntries, maxBytes: costlyBytes, maxAgeMs: costlyMaxAgeMs })
    const count = await kept.recall((key, answer) => this.costly.set(key, answer))
    let failing = false
    const timer = setInterval(() => {
      try {
        kept.flush()
        failing = false
      }
      catch (error) {
        if (!failing) log.warn(`[search] could not write ${file}; the next version starts without the latest answers`, error)
        failing = true
      }
    }, FLUSH_MS)
    timer.unref()
    this.onDisk = { kept, timer }
    return count
  }

  /** Leaves the file: another release serves. */
  stopRemembering(): void {
    if (!this.onDisk) return
    clearInterval(this.onDisk.timer)
    this.onDisk.kept.close()
    this.onDisk = undefined
  }

  private get settings() {
    return config.mapshq.typesense
  }

  /**
   * A slot for one call to Typesense, of `maxInFlight` (0: no limit). A busy
   * engine answers fewer searches the more it is given at once (at 15.5M
   * documents on four cores: 38 a second four at a time, 30 eight at a
   * time, #6), so calls past the limit wait here, in order, until a slot
   * frees or `signal` gives up. A slot is held until Typesense answers, even
   * after the caller stopped waiting: the engine is still working on it.
   */
  private async acquire(signal: AbortSignal): Promise<() => void> {
    const max = this.settings.maxInFlight
    if (!(max > 0))
      return () => {}
    if (this.inFlight < max) {
      this.inFlight++
      return this.releaser()
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        const at = this.waiting.indexOf(grant)
        if (at >= 0) this.waiting.splice(at, 1)
        reject(signal.reason ?? new DOMException('The operation timed out.', 'TimeoutError'))
      }
      const grant = (): void => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      }
      if (signal.aborted)
        return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
      this.waiting.push(grant)
    })
    return this.releaser()
  }

  /** Gives the slot to the next waiting call, or frees it. */
  private releaser(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      const next = this.waiting.shift()
      if (next) next()
      else this.inFlight--
    }
  }

  /**
   * Runs a driver call. An engine that cannot be reached, or that answers 503
   * because it is still loading its index after a start, becomes
   * `IndexUnavailableError` (degraded mode may answer); one that is up but
   * did not answer within `timeoutMs`, or had no slot free within
   * `queueTimeoutMs` (`IndexBusyError`), becomes `IndexTimeoutError`: the
   * request is shed, or answered from disk when it only waited (#262). The
   * two limits differ on purpose: a queue that long is overload, while a search
   * already running is answered soon and costs the same if nobody waits. Five unreachable answers
   * running open the circuit for five seconds, failing fast. Timeouts never
   * open it: they come from a queue of costly queries, and opening it would
   * shed the cheap ones too. Creating and dropping a release pass a
   * `limitMs` of their own: `timeoutMs` is a search's patience.
   */
  private async guarded<T>(what: string, run: (signal: AbortSignal) => Promise<T>, outer?: AbortSignal, limitMs?: number): Promise<T> {
    const now = Date.now()
    if (this.circuitOpenUntil > now)
      throw new IndexUnavailableError(`Typesense ${what} skipped: circuit open`)
    const { queueTimeoutMs } = this.settings
    const timeoutMs = limitMs ?? this.settings.timeoutMs
    const within = (ms: number): AbortSignal => AbortSignal.any([AbortSignal.timeout(ms), ...(outer ? [outer] : [])])
    let queued = true
    try {
      const release = await this.acquire(within(queueTimeoutMs))
      queued = false
      const signal = within(timeoutMs)
      // The connection gets longer than the caller: a call keeps its slot
      // until Typesense answers, and an engine that never does frees it.
      const call = run(AbortSignal.timeout(timeoutMs * 10)).finally(release)
      call.catch(() => {})
      const value = await new Promise<T>((resolve, reject) => {
        const onAbort = (): void => reject(signal.reason ?? new DOMException('The operation timed out.', 'TimeoutError'))
        if (signal.aborted) return onAbort()
        signal.addEventListener('abort', onAbort, { once: true })
        call.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
      })
      this.consecutiveFailures = 0
      this.circuitOpenUntil = 0
      return value
    }
    catch (error) {
      if (outer?.aborted) throw error
      const message = error instanceof Error ? error.message : String(error)
      const notReady = (error as { status?: number })?.status === 503
      const unreachable = notReady || /ECONNREFUSED|ConnectionRefused|fetch failed|Unable to connect|ECONNRESET|socket hang up/i.test(message)
      const timedOut = !unreachable && ((error as Error)?.name === 'TimeoutError' || /timed? ?out/i.test(message))
      if (timedOut)
        throw queued ? new IndexBusyError(`Typesense ${what} had no slot free within ${queueTimeoutMs} ms`) : new IndexTimeoutError(`Typesense ${what} did not answer within ${timeoutMs} ms`)
      if (unreachable) {
        this.consecutiveFailures++
        if (this.consecutiveFailures >= TypesenseStreetIndex.CIRCUIT_THRESHOLD)
          this.circuitOpenUntil = Date.now() + TypesenseStreetIndex.CIRCUIT_OPEN_MS
        throw new IndexUnavailableError(`Typesense ${what} failed: ${message}`)
      }
      throw error
    }
  }

  /**
   * The filters a search does without, for its hits to be checked against
   * afterwards. Typesense takes 0.4 to 1.3 s for two filters when one of them
   * fits most records and the words few: `klek` for streets in Slovenia, or
   * `rd shreveport` for towns in the United States, 442 ms, and 22 ms without
   * the country (#343, #262). So a search gets the one that fits the fewest:
   * the cells, the kind when it is not streets, or the country.
   */
  private leftOut(h: StreetHypothesis, cells?: readonly number[]): Array<'country' | 'kind'> {
    if (h.town !== undefined || h.categories?.length)
      return []
    const byKind = !!h.kinds?.length && !h.kinds.includes('street')
    return [
      ...(h.countries?.length && (cells?.length || byKind) ? ['country' as const] : []),
      ...(h.kinds?.length && !byKind && (cells?.length || h.countries?.length) ? ['kind' as const] : []),
    ]
  }

  /**
   * The search with the filters its hits do not fit, when those filled its
   * page and there are more: with that many hits a second filter costs little.
   * Also when none of its hits fits, unless a search beside it covers for it
   * (`alone`): the engine leaves out a word or tries a typo only when nothing
   * matches, and `palit 51280 rab` matched a postcode's record, so the street
   * Palit at that postcode was never looked for (#339).
   */
  private crowdedOut(h: StreetHypothesis, leftOut: ReadonlyArray<'country' | 'kind'>, result: SearchEngineMultiSearchResult | undefined, alone = false): string[] {
    const hits = (result?.hits ?? []) as Array<Record<string, any>>
    const more = totalHits(result) > hits.length
    const looser = alone && (!!h.dropTokens || h.typos !== false)
    if (!hits.length || (!more && !looser))
      return []
    const asked = { country: (h.countries ?? []) as readonly string[], kind: (h.kinds ?? []) as readonly string[] }
    const missed = leftOut.filter(field => hits.some(hit => !asked[field].includes(hit[field])))
    const fitting = hits.filter(hit => missed.every(field => asked[field].includes(hit[field]))).length
    return (more ? fitting < Math.min(hits.length, h.limit ?? this.settings.perPage) : !fitting) ? missed.map(field => listFilter(field, asked[field])) : []
  }

  private searchParams(h: StreetHypothesis, tokens: string[], cells?: readonly number[], cutoffMs?: number): SearchEngineSearchParams {
    const s = this.settings
    const fields = QUERY_FIELDS.filter(f => !h.fields || h.fields.includes(f))
    const weights = fields.map(f => s.queryByWeights[QUERY_FIELDS.indexOf(f)])
    const prefix = h.prefix ?? true
    const filters: string[] = []
    const { town } = h
    const later = this.leftOut(h, cells)
    // Only streets have a town, and its key has the country, so it is all
    // there is to ask: any filter beside it costs, one for streets a second (#343).
    if (town !== undefined) filters.push(`town:=[${(h.countries?.length ? h.countries : PROFILE_COUNTRIES).map(country => townKey(country, town)).join(',')}]`)
    else if (h.countries?.length && !later.includes('country')) filters.push(listFilter('country', h.countries))
    if (town === undefined && h.kinds?.length && !later.includes('kind')) filters.push(listFilter('kind', h.kinds))
    if (h.categories?.length) filters.push(listFilter('categories', h.categories))
    if (cells?.length) filters.push(`cell:=[${cells.join(',')}]`)
    const isWildcard = tokens.length === 0 && Boolean(h.categories?.length)
    const sort = isWildcard ? [] : [`_text_match(buckets: ${s.buckets}):desc`]
    if (h.proximity && usesIndexedLocation(h.kinds)) {
      if (isWildcard) {
        // Category search ranks by distance alone (#151): the exact point, so
        // the nearest place comes first and its distance is true.
        sort.push(`location(${h.proximity.lat}, ${h.proximity.lng}):asc`)
      }
      else {
        // Quantize proximity to 0.01° (~1.1 km, finer than geoPrecisionKm: 3) so
        // nearby callers share Typesense's bounded search cache.
        const qLat = Math.round(h.proximity.lat * 100) / 100
        const qLng = Math.round(h.proximity.lng * 100) / 100
        sort.push(`location(${qLat}, ${qLng}, precision: ${s.geoPrecisionKm}km):asc`)
      }
      if (h.radiusMeters !== undefined)
        filters.push(`location:(${h.proximity.lat}, ${h.proximity.lng}, ${h.radiusMeters / 1000} km)`)
    }
    sort.push('importance:desc')
    // Only a configured cutoff is sent, capped by the caller's remaining time:
    // Typesense 30.2 answers a search that reaches its cutoff with 408 and no
    // results, so sending the remaining time by default turned every broad
    // query ("main st", 200 ms at 15.5M documents) into a failure.
    const effectiveCutoff = s.searchCutoffMs > 0
      ? (cutoffMs !== undefined && cutoffMs > 0 ? Math.min(s.searchCutoffMs, Math.ceil(cutoffMs)) : s.searchCutoffMs)
      : 0
    return {
      q: isWildcard ? '*' : tokens.join(' '),
      query_by: fields.join(','),
      query_by_weights: weights.join(','),
      // The last token is a prefix while typing; `region` never is (ADR 0001).
      prefix: fields.map(f => (prefix && f !== 'region' ? 'true' : 'false')).join(','),
      num_typos: h.typos === false ? 0 : s.numTypos,
      min_len_1typo: h.shortTypos ? Math.min(s.minLen1Typo, MIN_SHORT_TYPO_LETTERS) : s.minLen1Typo,
      min_len_2typo: 100,
      typo_tokens_threshold: s.typoTokensThreshold,
      // Down to `st` alone, unless the shorter queries are asked for one by one (`withoutLast`).
      drop_tokens_threshold: h.dropTokens && leastKept(tokens) === 1 ? 1 : 0,
      drop_tokens_mode: 'right_to_left',
      enable_typos_for_numerical_tokens: false,
      prioritize_token_position: true,
      text_match_type: s.textMatchType,
      max_candidates: s.maxCandidates,
      limit: later.length ? Math.max(h.limit ?? s.perPage, s.maxPerPage) : h.limit ?? s.perPage,
      ...(effectiveCutoff > 0 ? { search_cutoff_ms: effectiveCutoff } : {}),
      highlight_fields: 'none',
      exclude_fields: 'cell,town',
      use_cache: true,
      cache_ttl: s.cacheTtlSeconds,
      sort_by: sort.join(','),
      ...(filters.length ? { filter_by: filters.join(' && ') } : {}),
      ...(filters.length === 1 && (cells?.length || filters[0]!.startsWith('country:')) && (everyStreetHas(tokens, prefix) || (!cells?.length && h.countries!.every(country => SMALL_COUNTRIES.has(country)))) ? FILTER_FIRST : {}),
    }
  }

  /**
   * One request to the engine, a result per search. The server refuses a whole
   * search that asks for more than a page (`max-per-page`, config/cloud.ts), so
   * one that does is asked page by page in the same request. What two readings
   * share is asked once: `avenida doctor k` and `avenida dr k` both look for
   * the `k`, and the engine works through a request one search at a time.
   */
  private async askPages(searches: SearchEngineMultiSearchQuery[], signal: AbortSignal, { onEngineSearches }: SearchOptions = {}): Promise<{ results: SearchEngineMultiSearchResult[] }> {
    const size = this.settings.maxPerPage
    const pages = searches.flatMap((search, of) => {
      const count = Math.max(1, Math.ceil((search.limit ?? 0) / size))
      return count === 1
        ? [{ of, search }]
        : Array.from({ length: count }, (_, page) => ({ of, search: { ...search, limit: size, offset: (search.offset ?? 0) + page * size } }))
    })
    const asked = performance.now()
    const keys = pages.map(({ search }) => JSON.stringify(search))
    const kept = await Promise.all(keys.map(async key => unpack(await this.costly.get<Uint8Array>(key))))
    const firstOf = new Map<string, number>()
    const missing = pages.filter((_, i) => !kept[i] && !firstOf.has(keys[i]!) && !!firstOf.set(keys[i]!, firstOf.size))
    const found = missing.length ? (await this.driver.multiSearch(missing.map(p => p.search), {}, { signal })).results : []
    const answers = kept.map((answer, i) => answer ?? found[firstOf.get(keys[i]!)!]!)
    const isAsked = (i: number): boolean => !kept[i] && keys.indexOf(keys[i]!) === i
    for (const [i, answer] of answers.entries()) {
      if (kept[i]) {
        this.onDisk?.kept.touch(keys[i]!)
      }
      else if (isAsked(i) && answer && !answer.error && answer.processingTimeMs >= this.settings.costlyMs) {
        const packed = pack(answer)
        await this.costly.set(keys[i]!, packed)
        this.onDisk?.kept.add(keys[i]!, packed)
      }
    }
    onEngineSearches?.({
      ms: performance.now() - asked,
      searches: pages.map(({ search }, i) => {
        const answer = answers[i]
        return { q: String(search.q), fields: String(search.query_by), prefix: String(search.prefix), ...(search.filter_by ? { filter: String(search.filter_by) } : {}), found: totalHits(answer), ms: answer && !answer.error && isAsked(i) ? answer.processingTimeMs : 0, ...(kept[i] ? { kept: true as const } : {}) }
      }),
    })
    if (pages.length === searches.length)
      return { results: answers }
    return {
      results: searches.map((search, i): SearchEngineMultiSearchResult => {
        const own = answers.filter((_, n) => pages[n]!.of === i)
        const first = own[0]!
        const hits: typeof first.hits = []
        for (const page of own) {
          if (page.error)
            return page
          hits.push(...page.hits)
        }
        return first.error || own.length === 1 ? first : { ...first, hits: hits.slice(0, search.limit) }
      }),
    }
  }

  /** Whether `collection` has the `town` field. A release imported before it does not, and finds nothing by town. */
  private async keepsTowns(collection: string, signal?: AbortSignal): Promise<boolean> {
    if (this.townsIn?.collection !== collection) {
      const index = await this.guarded('town field', () => this.driver.getIndex(collection), signal) as { fields?: Array<{ name: string }> }
      this.townsIn = { collection, kept: !!index.fields?.some(field => field.name === 'town') }
    }
    return this.townsIn.kept
  }

  /** A page of the names that have all of `words`, as typed, and more (`NOT_EXACT` unless `exactFirst`). */
  private namesPage(h: StreetHypothesis, words: string[], cells?: readonly number[], cutoffMs?: number, exactFirst = false): SearchEngineSearchParams {
    return { ...this.searchParams({ ...h, fields: nameFields(h), prefix: false, typos: false, dropTokens: false, limit: this.settings.letterHintDepth }, words, cells, cutoffMs), ...(exactFirst ? {} : NOT_EXACT) }
  }

  /**
   * The largest towns with the words before two trailing letters in their name.
   * A page of names has the streets first: for `palm sp` fifty Palm Streets,
   * and no Palm Springs. Without the letters it costs a few milliseconds.
   * Undefined where the towns are not wanted, or all that is.
   */
  private townsPage(h: StreetHypothesis, words: string[], cells?: readonly number[], cutoffMs?: number): SearchEngineSearchParams | undefined {
    if (h.kinds?.length && !(h.kinds.includes('place') && h.kinds.includes('street')))
      return undefined
    return { ...this.namesPage({ ...h, kinds: ['place'] }, words, cells, cutoffMs), sort_by: 'importance:desc' }
  }

  /**
   * The hypotheses of only common words (`onlyCommon`) that the streets near
   * the point answer, each with its hits. A search for `rue` or `via` walks
   * through every street that has it, millions, however few are near, and takes
   * a second on production (#6, #343). So the word is not searched for: the
   * most important streets near the point are read, and those with it kept.
   * Letters after it are searched for alone, near the point: as a filter they
   * gather every word they begin in the whole index first (`via ro`: each
   * `road`). Not where they are such a word already: `de` is in millions of
   * names as well, and any `rue` begins with the `r` of `rue r`. The towns with that name are asked for beside it. An avenue
   * or a boulevard counts for more than a rue (`Importance.ts`), so near Paris
   * the first pages have few: the words are searched for near the point then,
   * and where too few are near after all, the search goes on as typed.
   */
  private async nearFirst(collection: string, hypotheses: readonly StreetHypothesis[], options: SearchOptions): Promise<Map<StreetHypothesis, StreetHit[]>> {
    const answered = new Map<StreetHypothesis, StreetHit[]>()
    const searches: SearchEngineMultiSearchQuery[] = []
    const plan = hypotheses.flatMap((h) => {
      const tokens = tokenize(h.text)
      const fields = nameFields(h)
      const common = fields.length && h.town === undefined && !h.categories?.length ? onlyCommon(tokens, h.prefix ?? true) : undefined
      const boxCells = common && h.bbox ? cellsInBbox(h.bbox) : undefined
      const near = common ? cellsNear(h, boxCells) : []
      if (!common || !near.length) return []
      const { words, start } = common
      const names = this.namesPage(h, words, near, options.cutoffMs)
      const inAWord = !!start && words.some(word => word.startsWith(start))
      const streets = { ...names, q: start && !inAWord && !COMMON_WORDS.has(start) ? start : '*', prefix: fields.map(() => 'true').join(','), sort_by: STREETS_FIRST }
      const largest = this.townsPage(h, words, boxCells, options.cutoffMs)
      return [{
        h,
        tokens,
        typed: words,
        start,
        fields,
        inAWord,
        names,
        near,
        words: start && !inAWord
          ? { ...this.searchParams({ ...h, fields, prefix: true, typos: false, dropTokens: false, limit: this.settings.letterHintDepth }, [...words, start], near, options.cutoffMs), ...NOT_EXACT }
          // Every one of them matches as well, so for a letter the most important are read, as above.
          : { ...names, ...(inAWord ? { sort_by: STREETS_FIRST, limit: this.settings.letterHintDepth * NEAR_PAGES } : {}) },
        pages: Array.from({ length: NEAR_PAGES }, (_, page) => searches.push({ index: collection, ...streets, offset: page * this.settings.letterHintDepth }) - 1),
        ...(largest ? { towns: searches.push({ index: collection, ...largest }) - 1 } : {}),
      }]
    })
    if (!plan.length) return answered
    const { results } = await this.guarded('search', signal => this.askPages(searches, signal, options), options.signal)
    const { letterHintEnough, perPage, buckets } = this.settings
    type Plan = typeof plan[number]
    // Each has the words as typed, so none matches better than another.
    const named = ({ h, tokens, typed, start, fields }: Plan, result: SearchEngineMultiSearchResult | undefined): StreetHit[] => !result || result.error
      ? []
      : this.toHits((result.hits ?? []) as Array<Record<string, any>>, { ...h, fields, dropTokens: false }, tokens, 1, true)
          .filter(hit => hit.matchedFields !== undefined && (!start || startsAWord(hit.document, fields, start, typed)))
          .map(hit => ({ ...hit, textScore: 1 }))
    const enoughFor = ({ h }: Plan): number => Math.min(h.limit ?? perPage, letterHintEnough)
    const largest = (entry: Plan): StreetHit[] => named(entry, entry.towns === undefined ? undefined : results[entry.towns]).slice(0, MAX_TOWNS_BEGUN)
    const nearOf = (entry: Plan, pages: ReadonlyArray<SearchEngineMultiSearchResult | undefined>): StreetHit[] => {
      const known = new Set(largest(entry).map(hit => hit.document.id))
      return pages.flatMap(page => named(entry, page)).filter(({ document }) => !known.has(document.id) && !!known.add(document.id))
    }
    const answer = (entry: Plan, near: StreetHit[]): void => {
      answered.set(entry.h, [...largest(entry), ...near.sort((a, b) => compareHits(a, b, buckets))].slice(0, entry.h.limit ?? perPage))
    }
    let short: Array<{ entry: Plan, read: Array<SearchEngineMultiSearchResult | undefined> }> = []
    for (const entry of plan) {
      const read = entry.pages.map(i => results[i])
      const near = nearOf(entry, read)
      if (near.length >= enoughFor(entry)) answer(entry, near)
      // Where the pages have every street there is, no search finds more.
      else if (read.every(result => result && !result.error) && totalHits(read[0]) > read.reduce((sum, result) => sum + (result?.hits?.length ?? 0), 0)) short.push({ entry, read })
    }
    // Outside the largest cities a few hundred streets near the point are called avenue, or `ulica`: they are read, all of
    // them. Looking for a word that begins with `k` beside it takes the engine up to 900 ms there, and finds no other
    // (#343). A letter may be short for a type as well (`piazza del f`), and two of them are in too many names (`rue de`).
    const begun = short.filter(({ entry }) => entry.start && !entry.inAWord && (entry.start.length === 1 || !COMMON_WORDS.has(entry.start)))
    if (begun.length) {
      const known = await this.allNear(collection, begun.map(({ entry }) => entry), options)
      for (const { entry, read } of begun) {
        const pages = known.get(entry)
        const near = pages ? nearOf(entry, [...read, ...pages]) : []
        if (near.length >= enoughFor(entry)) answer(entry, near)
      }
      short = short.filter(({ entry }) => !known.has(entry))
    }
    for (let asked = short, offset = 0; asked.length; offset += NEAR_PAGES * this.settings.letterHintDepth) {
      const again = await this.guarded('search', signal => this.askPages(asked.map(({ entry }) => ({ index: collection, ...entry.words, ...(offset ? { offset } : {}) })), signal, options), options.signal)
      asked.forEach(({ entry, read }, i) => {
        read.push(again.results[i])
        const near = nearOf(entry, read)
        if (near.length >= enoughFor(entry)) answer(entry, near)
      })
      // Every street found has the letter of `rue r` in `rue`, so twice as many are read when the first have few in another word.
      asked = offset ? [] : asked.filter(({ entry }, i) => entry.inAWord && !answered.has(entry.h) && !again.results[i]?.error)
    }
    return answered
  }

  /**
   * Every street near the point with a name that has the words typed, where
   * they are few enough to read. A page past the 250 best takes the engine four
   * times as long as the ones before it, so more than that are read cell by
   * cell: 750 avenues in nine cells are 80 in each. Undefined where a cell has
   * more, as in Paris.
   */
  private async allNear<T extends { h: StreetHypothesis, typed: string[], near: readonly number[], names: SearchEngineSearchParams }>(collection: string, entries: readonly T[], options: SearchOptions): Promise<Map<T, SearchEngineMultiSearchResult[]>> {
    const { letterHintDepth: depth } = this.settings
    const most = depth * MAX_QUICK_PAGES
    const ask = async (searches: SearchEngineSearchParams[]): Promise<SearchEngineMultiSearchResult[]> => searches.length
      ? (await this.guarded('search', signal => this.askPages(searches.map(search => ({ index: collection, ...search })), signal, options), options.signal)).results
      : []
    const whole = await ask(entries.map(({ names }) => names))
    type Part = { entry: T, search: SearchEngineSearchParams, page?: SearchEngineMultiSearchResult }
    const parts = entries.flatMap((entry, i): Part[] => {
      const page = whole[i]
      if (!page || page.error || totalHits(page) > most * entry.near.length / 2) return []
      return totalHits(page) <= most
        ? [{ entry, search: entry.names, page }]
        : entry.near.map(cell => ({ entry, search: this.namesPage(entry.h, entry.typed, [cell], options.cutoffMs) }))
    })
    const cells = await ask(parts.filter(part => !part.page).map(part => part.search))
    const read = parts.map(part => ({ ...part, page: part.page ?? cells.shift() }))
    const unread = new Set(read.filter(({ page }) => !page || page.error || totalHits(page) > most).map(({ entry }) => entry))
    const rest = read.filter(({ entry }) => !unread.has(entry)).flatMap(({ entry, search, page }) =>
      Array.from({ length: Math.max(0, Math.ceil(totalHits(page) / depth) - 1) }, (_, n) => ({ entry, search: { ...search, offset: (n + 1) * depth } })))
    const others = await ask(rest.map(({ search }) => search))
    const known = new Map<T, SearchEngineMultiSearchResult[]>()
    for (const { entry, page } of read) {
      if (page && !unread.has(entry)) known.set(entry, [...known.get(entry) ?? [], page])
    }
    rest.forEach(({ entry }, i) => {
      if (others[i]!.error) known.delete(entry)
      known.get(entry)?.push(others[i]!)
    })
    return known
  }

  /**
   * The hypotheses that end in a letter or two and that the names with the words
   * before them answer, each with its results. The engine tries every word such
   * letters start and joins it with the rest: `elm st` takes it half a second,
   * near a point a second, and typing like that was 71% of its time (#6, #343).
   * The names with `elm` take a few milliseconds, and a page of them is full of
   * Elm Streets. Only names, because every street of Oak Park has `oak` too.
   * Near a point, enough around it are an answer, beside what the country's
   * page has: towns come first there, and many are called Cedar or Washington.
   * So the next pages are looked through too, where the first has a share of the
   * names wanted: those near the point where it has more than a page. Fewer
   * are an answer when they are all there is and one is called just that
   * (Camden Street for `camden st`), or goes on so (Grand Trunk Avenue for
   * `grand tr`), no town has the words for its name, and none called just the
   * words before is in a town so begun. Else (`via po`) the
   * search goes on as typed. `read` gets the hypotheses whose names are all
   * known, and `many` those with too many names to know. One letter is answered
   * here only where more names have the words than `search` looks through
   * (`west r`: 5,000 names take 40 ms, and all streets with `west` 260).
   */
  private async namesFirst(collection: string, hypotheses: readonly StreetHypothesis[], options: SearchOptions, read: Map<StreetHypothesis, SearchEngineMultiSearchResult[]>, many: Set<StreetHypothesis>): Promise<{ answered: Map<StreetHypothesis, SearchEngineMultiSearchResult[]>, towns: Map<StreetHypothesis, StreetHit[]>, looked: Set<StreetHypothesis>, cut: Map<StreetHypothesis, NearCut> }> {
    const answered = new Map<StreetHypothesis, SearchEngineMultiSearchResult[]>()
    const towns = new Map<StreetHypothesis, StreetHit[]>()
    const looked = new Set<StreetHypothesis>()
    const cut = new Map<StreetHypothesis, NearCut>()
    const short = hypotheses.flatMap((h) => {
      const tokens = tokenize(h.text)
      const start = begunWord(tokens, h.prefix ?? true)
      const fields = nameFields(h)
      if (!start || !fields.length || h.town !== undefined || h.categories?.length) return []
      // Half a country is called avenue, and few of the first go on with `at`: that page is not worth its price.
      const common = tokens.slice(0, -1).every(word => TYPES_AND_ARTICLES.has(word)) && (start.length === 1 || !COMMON_WORDS.has(start))
      return common && !cellsNear(h, h.bbox ? cellsInBbox(h.bbox) : undefined).length ? [] : [{ h, tokens, start, fields }]
    })
    if (!short.length) return { answered, towns, looked, cut }
    const searches: SearchEngineMultiSearchQuery[] = []
    const plan = short.map(({ h, tokens, start, fields }) => {
      const boxCells = h.bbox ? cellsInBbox(h.bbox) : undefined
      const near = cellsNear(h, boxCells)
      const indices = [...(near.length ? [near] : []), boxCells].map(cells =>
        searches.push({ index: collection, ...this.namesPage(h, tokens.slice(0, -1), cells, options.cutoffMs) }) - 1)
      const page = this.townsPage(h, tokens.slice(0, -1), boxCells, options.cutoffMs)
      return { h, tokens, start, fields, indices, ...(page ? { towns: searches.push({ index: collection, ...page }) - 1 } : {}) }
    })
    const { results } = await this.guarded('search', signal => this.askPages(searches, signal, options), options.signal)
    const { letterHintDepth: depth, letterHintPages: most, letterHintEnough, perPage } = this.settings
    type Plan = typeof plan[number]
    const enoughFor = ({ h }: Plan): number => Math.min(h.limit ?? perPage, letterHintEnough)
    const named = ({ h, tokens, start, fields }: Plan, own: readonly SearchEngineMultiSearchResult[]): StreetHit[] =>
      own.flatMap(result => this.toHits((result.hits ?? []) as Array<Record<string, any>>, h, tokens, 1, false))
        .filter(hit => !hit.droppedTokens && hit.matchedFields !== undefined && startsAWord(hit.document, fields, start, tokens.slice(0, -1)))
    const wanted = (entry: Plan, own: readonly SearchEngineMultiSearchResult[]): number =>
      new Set(named(entry, own).map(hit => hit.document.id)).size
    const isAll = (result: SearchEngineMultiSearchResult): boolean => totalHits(result) <= (result.hits?.length ?? 0)
    // Readings that may be a town's streets, under any of their spellings.
    const mayBeTown = new Set(plan.filter((entry) => {
      const places = entry.towns === undefined ? undefined : results[entry.towns]
      return !places || !!places.error || (places.hits as Array<Record<string, any>>).some(hit => namesOf(fromEngine(hit)).some(called => called.join(' ') === entry.tokens.slice(0, -1).join(' ')))
    }).map(({ h }) => readingOf(h)))
    // Piazza Dante in Rome is meant by `piazza dante ro` as well as Piazza Dante Rosati: `allNamed` has both, from the same pages.
    const isInTownBegun = ({ h, tokens, start }: Plan, own: readonly SearchEngineMultiSearchResult[]): boolean => {
      const words = tokens.slice(0, -1)
      return !!wholeName(tokens, true) && own.flatMap(result => (result.hits ?? []) as Array<Record<string, any>>).map(fromEngine).some(document =>
        namesOf(document).some(called => called.join(' ') === words.join(' ')) && startsAWord(document, PREFIX_FIELDS.filter(f => !h.fields || h.fields.includes(f)), start, words))
    }
    const isCalledThat = (entry: Plan, own: readonly SearchEngineMultiSearchResult[]): boolean => {
      const hits = named(entry, own)
      if (hits.some(hit => isNamedWithType(hit, entry.tokens))) return true
      return !mayBeTown.has(readingOf(entry.h)) && hits.some(hit => goesOn(hit, entry.tokens.slice(0, -1), entry.start)) && !isInTownBegun(entry, own)
    }
    // `Main St` typed out, and more of them around the point than were read: the next street of that name may be none of these.
    const cutShort = (entry: Plan, pages: readonly SearchEngineMultiSearchResult[]): void => {
      const { h, tokens, start, fields } = entry
      if (h.proximity && start.length > 1 && named(entry, pages).some(hit => isNamedWithType(hit, tokens)))
        cut.set(h, { search: searches[entry.indices[0]!]!, isWanted: document => startsAWord(document, fields, start, tokens.slice(0, -1)) })
    }
    const further: Array<{ entry: Plan, counted: SearchEngineMultiSearchResult[], rest: SearchEngineMultiSearchResult[], searches: SearchEngineMultiSearchQuery[], isAll: boolean, allRead: boolean }> = []
    for (const entry of plan) {
      const largest = entry.towns === undefined ? undefined : results[entry.towns]
      const single = entry.start.length === 1
      if (largest && !single) towns.set(entry.h, named(entry, [largest]).slice(0, MAX_TOWNS_BEGUN).map(hit => ({ ...hit, textScore: 1 })))
      const own = entry.indices.map(i => results[i]!)
      if (own.some(result => !result || result.error)) continue
      const enough = enoughFor(entry)
      const near = own.length > 1 ? own[0]! : undefined
      const country = own.at(-1)!
      if (totalHits(country) > depth * MAX_NAMED_PAGES) many.add(entry.h)
      if (single && totalHits(country) <= depth * most) continue
      looked.add(entry.h)
      if (near && wanted(entry, [near]) >= enough) {
        answered.set(entry.h, own)
        if (!isAll(near)) cutShort(entry, [near])
        continue
      }
      if (isAll(country)) read.set(entry.h, own)
      if (isAll(country) && isCalledThat(entry, own)) {
        answered.set(entry.h, own)
        continue
      }
      // More of them may be near than the page has, so the country's do not answer then.
      const nearer = !!near && !isAll(near)
      if (!nearer && (wanted(entry, [country]) >= enough || (isAll(country) && wanted(entry, own) >= enough))) {
        answered.set(entry.h, own)
        continue
      }
      const first = nearer ? near : country
      if (isAll(first) || first.error || first.processingTimeMs > this.settings.letterHintPageMs) continue
      // All of them where they are few and quick to read (`white co`, 452 in Canada), or else some, where that promises enough.
      const all = Math.ceil(totalHits(first) / depth)
      const count = !single && all <= MAX_NAMED_PAGES && readingMs(first, all) <= this.settings.letterHintPageMs ? all : most
      if (count === all || wanted(entry, [first]) * most >= enough) {
        const search = searches[entry.indices.at(nearer ? 0 : -1)!]!
        further.push({ entry, isAll: !nearer && count === all, allRead: count === all, counted: nearer ? [first] : own, rest: nearer ? [country] : [], searches: Array.from({ length: count - 1 }, (_, page) => ({ ...search, offset: (page + 1) * depth })) })
      }
    }
    if (further.length) {
      const again = await this.guarded('search', signal => this.askPages(further.flatMap(f => f.searches), signal, options), options.signal)
      for (const { entry, counted, rest, searches: asked, isAll, allRead } of further) {
        const pages = again.results.splice(0, asked.length)
        if (isAll && pages.every(result => !result.error)) read.set(entry.h, [...counted, ...pages])
        if (pages.every(result => !result.error) && (wanted(entry, [...counted, ...pages]) >= enoughFor(entry) || (isAll && isCalledThat(entry, [...counted, ...pages])))) {
          // The country's after all near the point: the list is cut before it is sorted by distance.
          answered.set(entry.h, [...counted, ...pages, ...rest])
          if (rest.length && !allRead) cutShort(entry, [...counted, ...pages])
        }
      }
    }
    return { answered, towns, looked, cut }
  }

  /**
   * The hypotheses that name a street and begin its town, code or region
   * (`rue clark mo`), where few enough streets have the name to look at each.
   * The engine finds Canada's ten in a millisecond, and then takes 350 to try
   * every word that starts with `mo` in five fields (#343). So the names are
   * read, all of them, and those with the last word anywhere are the answer.
   * Not when none is called just what was typed, or goes on with the word begun
   * (`docteur pe`, Docteur-Penfield): `saint` in `rue principale saint an`
   * begins the town, and a street that has it is another one. With `misspelt`,
   * those spelled almost like it (`rue de la cathedale mo`, `wialton st`). The
   * names in `read` are known already, and those read here are added to it.
   */
  private async allNamed(collection: string, hypotheses: readonly StreetHypothesis[], options: SearchOptions, read: Map<StreetHypothesis, SearchEngineMultiSearchResult[]>, misspelt = false, many?: Set<StreetHypothesis>): Promise<Map<StreetHypothesis, Named>> {
    const answered = new Map<StreetHypothesis, Named>()
    const plan = hypotheses.flatMap((h) => {
      const tokens = tokenize(h.text)
      const whole = wholeName(tokens, h.prefix ?? true)
      const words = whole ?? (misspelt && tokens.length === 2 ? tokens.slice(0, 1) : undefined)
      if (!words || !nameFields(h).length || h.town !== undefined || h.categories?.length) return []
      const cells = h.bbox ? cellsInBbox(h.bbox) : undefined
      // When the last word before the tail is a common word, `goesOn` is off so only
      // streets named literally `words` can settle `allNamed`; keep Typesense's exact-match
      // priority on page 1 so we skip pages 2..20 whenever none on page 1 matches exactly.
      const exactOnly = !misspelt && COMMON_WORDS.has(words.at(-1)!)
      const names = this.namesPage(h, words, cells, options.cutoffMs, exactOnly)
      const typos = misspelt ? { num_typos: this.settings.numTypos } : {}
      return [{ h, tokens, words, exactOnly, search: { index: collection, ...names, ...typos } }]
    })
    const { letterHintDepth: depth, letterHintPageMs } = this.settings
    const hasExact = (entry: typeof plan[number], page: SearchEngineMultiSearchResult): boolean =>
      ((page.hits ?? []) as Array<Record<string, any>>).some((hit) => {
        const doc = fromEngine(hit)
        return (!entry.h.countries?.length || entry.h.countries.includes(doc.country))
          && (!entry.h.kinds?.length || entry.h.kinds.includes(doc.kind))
          && namesOf(doc).some(called => called.join(' ') === entry.words.join(' '))
      })
    const settle = (entry: typeof plan[number], pages: SearchEngineMultiSearchResult[]): void => {
      const { h, tokens, words } = entry
      read.set(h, pages)
      const having = this.toHits(pages.flatMap(page => page.hits ?? []) as Array<Record<string, any>>, h, tokens, 1, true).filter(misspelt ? isNear : isWhole)
      const isIt = (hit: StreetHit): boolean => misspelt
        ? isNamedWithType(hit, tokens, true) || (words.length > 1 && namesOf(hit.document).some(called => called.length === words.length))
        : goesOn(hit, words, tokens.at(-1)!) || namesOf(hit.document).some(called => called.join(' ') === words.join(' '))
      if (having.some(isIt)) answered.set(h, { pages, misspelt })
    }
    const asked = plan.filter((entry) => {
      const pages = read.get(entry.h)
      if (pages) settle(entry, pages)
      return !pages
    })
    if (!asked.length) return answered
    const { results } = await this.guarded('search', signal => this.askPages(asked.map(p => p.search), signal, options), options.signal)
    const further = asked.flatMap((entry, i) => {
      const first = results[i]
      if (!first || first.error) return []
      const pages = Math.ceil(totalHits(first) / depth)
      if (pages <= 1) settle(entry, [first])
      if (pages > MAX_NAMED_PAGES) many?.add(entry.h)
      if (entry.exactOnly && !hasExact(entry, first)) return []
      return pages > 1 && pages <= MAX_NAMED_PAGES && readingMs(first, pages) <= letterHintPageMs ? [{ entry, first, pages }] : []
    })
    if (further.length) {
      const again = await this.guarded('search', signal => this.askPages(further.flatMap(({ entry, pages }) =>
        Array.from({ length: pages - 1 }, (_, page) => ({ ...entry.search, offset: (page + 1) * depth }))), signal, options), options.signal)
      for (const { entry, first, pages } of further) {
        const rest = again.results.splice(0, pages - 1)
        if (rest.every(result => !result.error)) settle(entry, [first, ...rest])
      }
    }
    return answered
  }

  /**
   * The hypotheses whose words before the last one few enough records have, in
   * any field, to read them all (`ashdown close milton ke`: one). Those with the
   * last word begun are all there is: the search as typed finds the same after
   * trying every word that begins with `ke`, 180 ms in any country (#343). Where
   * none has it and no word is long enough to be misspelt, nothing has, and
   * what is left is the words without it. With `misspelt`, the records with the
   * words almost as typed (`treharme road barri ba`), for those that none has as
   * typed. Not the ones in `many`. `read` gets every hypothesis read to the end,
   * `absent` those whose words nothing has, where some may be dropped, and
   * `firstPages` the first page of those that too many have, by `foundBy`.
   */
  private async allWith(collection: string, hypotheses: readonly StreetHypothesis[], options: SearchOptions, read: Map<StreetHypothesis, SearchEngineMultiSearchResult[]>, many: ReadonlySet<StreetHypothesis>, absent: Set<StreetHypothesis>, firstPages: Map<string, SearchEngineMultiSearchResult>, misspelt = false): Promise<Map<StreetHypothesis, Named>> {
    const answered = new Map<StreetHypothesis, Named>()
    const plan = hypotheses.flatMap((h) => {
      const tokens = tokenize(h.text)
      const words = tokens.slice(0, -1)
      const small = !!h.countries?.length && h.countries.every(country => SMALL_COUNTRIES.has(country))
      const mayErr = h.typos !== false && words.some(word => typoBudget(word, h.shortTypos) > 0)
      // A longer last word begins few others, and words that every street has are never few, but in a small country.
      const begun = /^[a-z0-9]{1,2}$/.test(tokens.at(-1) ?? '')
      const worth = (begun && words.some(word => !COMMON_WORDS.has(word))) || (small && tokens.at(-1)!.length > 1)
      if (h.prefix === false || !words.length || many.has(h) || h.town !== undefined || h.categories?.length || (misspelt && !mayErr) || !worth) return []
      const search = this.searchParams({ ...h, prefix: false, typos: misspelt, dropTokens: false, limit: this.settings.letterHintDepth }, words, h.bbox ? cellsInBbox(h.bbox) : undefined, options.cutoffMs)
      return [{ h, tokens, mayErr, search: { index: collection, ...search, limit: this.settings.letterHintDepth, ...NOT_EXACT } }]
    })
    if (!plan.length) return answered
    const { letterHintDepth: depth, letterHintPageMs } = this.settings
    const settle = ({ h, tokens, mayErr }: typeof plan[number], pages: SearchEngineMultiSearchResult[]): void => {
      read.set(h, pages)
      const hits = this.toHits(pages.flatMap(page => page.hits ?? []) as Array<Record<string, any>>, h, tokens, 1, true)
      const last = tokens.at(-1)!
      // The letter has to begin another word. An answer here ends the search for other spellings, and `ø. farimagsgade
      // københavn k` has its `ø` in København Ø and its `k` in København: `østr` was not looked for in København K.
      const elsewhere = last.length > 2 || hits.some(hit => isNear(hit) && startsAWord(hit.document, PREFIX_FIELDS, last, tokens.slice(0, -1)))
      if (hits.some(misspelt ? isNear : isWhole)) {
        if (elsewhere) answered.set(h, { pages, misspelt })
      }
      else if (!pages.some(page => totalHits(page)) && (misspelt || !mayErr)) {
        // One word that nothing has leaves nothing to drop.
        if (h.dropTokens && tokens.length > 2) absent.add(h)
        else answered.set(h, { pages, misspelt, none: true })
      }
      else if (!mayErr && hits.some(isNear)) answered.set(h, { pages, misspelt: true })
      else if (!mayErr) answered.set(h, { pages, misspelt: false, none: true })
    }
    const { results } = await this.guarded('search', signal => this.askPages(plan.map(p => p.search), signal, options), options.signal)
    const further = plan.flatMap((entry, i) => {
      const first = results[i]
      if (!first || first.error) return []
      const pages = Math.ceil(totalHits(first) / depth)
      if (pages <= 1) settle(entry, [first])
      if (pages >= 1) firstPages.set(foundBy(entry.search, !misspelt), first)
      return pages > 1 && pages <= (entry.tokens.at(-1)!.length === 1 ? MAX_LETTER_PAGES : MAX_NAMED_PAGES) && readingMs(first, pages) <= letterHintPageMs ? [{ entry, first, pages }] : []
    })
    if (further.length) {
      const again = await this.guarded('search', signal => this.askPages(further.flatMap(({ entry, pages }) =>
        Array.from({ length: pages - 1 }, (_, page) => ({ ...entry.search, offset: (page + 1) * depth }))), signal, options), options.signal)
      for (const { entry, first, pages } of further) {
        const rest = again.results.splice(0, pages - 1)
        if (rest.every(result => !result.error)) settle(entry, [first, ...rest])
      }
    }
    return answered
  }

  async search(hypotheses: StreetHypothesis[], options: SearchOptions = {}): Promise<StreetHit[][]> {
    const collection = this.requireActive()
    const prepared = hypotheses.map((h) => {
      const tokens = tokenize(h.text)
      const hint = letterHint(tokens, h.prefix ?? true)
      // A trailing letter or two are searched as the words before them, whole and deeper;
      // `toHits` keeps the hits with a word starting with it.
      // A number of a digit or two is searched whole first: the engine takes 220 ms for every number `83` begins, postcodes too (#343).
      const number = tokens.length === 1 && (h.prefix ?? true) && /^\d{1,2}$/.test(tokens[0]!)
      const engine = number ? { h: { ...h, prefix: false }, tokens } : hint
        ? { h: { ...h, prefix: false, limit: Math.max(h.limit ?? this.settings.perPage, this.settings.letterHintDepth) }, tokens: tokens.slice(0, -1) }
        : { h, tokens }
      return { h, tokens, hint, engine, number }
    })
    const towns = prepared.some(p => p.h.town !== undefined) && await this.keepsTowns(collection, options.signal)
    const asked = prepared.filter(p => (p.tokens.length || p.h.categories?.length) && (p.h.town === undefined || towns))
    if (!asked.length) return hypotheses.map(() => [])
    const { cutoffMs } = options
    const nearby = await this.nearFirst(collection, asked.map(p => p.h), options)
    const read = new Map<StreetHypothesis, SearchEngineMultiSearchResult[]>()
    const many = new Set<StreetHypothesis>()
    const { answered: early, towns: begun, looked, cut: earlyCut } = await this.namesFirst(collection, asked.map(p => p.h).filter(h => !nearby.has(h)), options, read, many)
    const known = new Map<StreetHypothesis, Named>()
    const open = (): StreetHypothesis[] => asked.map(p => p.h).filter(h => !nearby.has(h) && !early.has(h) && !known.has(h))
    // Another spelling (`harbor st` for `harbour st`) adds only the names it has, once one is answered.
    const addSpellings = (names: ReadonlyMap<StreetHypothesis, SearchEngineMultiSearchResult[]>, misspelt = false): void => {
      const answered = new Set([...early.keys(), ...[...known].filter(([, { none }]) => !none).map(([h]) => h)].map(readingOf))
      for (const h of open()) {
        const pages = names.get(h)
        if (pages && answered.has(readingOf(h))) known.set(h, { pages, misspelt })
      }
    }
    addSpellings(read)
    for (const [h, names] of await this.allNamed(collection, open(), options, read, false, many)) known.set(h, names)
    addSpellings(read)
    const withWords = new Map<StreetHypothesis, SearchEngineMultiSearchResult[]>()
    const absent = new Set<StreetHypothesis>()
    const firstPages = new Map<string, SearchEngineMultiSearchResult>()
    for (const [h, names] of await this.allWith(collection, open(), options, withWords, many, absent, firstPages)) known.set(h, names)
    addSpellings(withWords)
    const unknown = open().filter(h => h.typos !== false && read.get(h)?.every(page => totalHits(page) === 0))
    if (unknown.length) {
      const near = new Map<StreetHypothesis, SearchEngineMultiSearchResult[]>()
      for (const [h, names] of await this.allNamed(collection, unknown, options, near, true)) known.set(h, names)
      addSpellings(near, true)
    }
    const nowhere = open().filter(h => withWords.get(h)?.every(page => totalHits(page) === 0))
    if (nowhere.length) {
      const near = new Map<StreetHypothesis, SearchEngineMultiSearchResult[]>()
      for (const [h, names] of await this.allWith(collection, nowhere, options, near, many, absent, firstPages, true)) known.set(h, names)
      addSpellings(near, true)
    }
    // Nothing has the words before the last, so it is dropped whatever it begins, and trying that takes 130 ms or more.
    const searchable = asked.filter(p => !early.has(p.h) && !nearby.has(p.h) && !known.has(p.h))
      .map(p => absent.has(p.h) && !p.hint ? { ...p, engine: { h: { ...p.h, prefix: false }, tokens: p.tokens.slice(0, -1) } } : p)

    // Build one multi-search request per keystroke. When a hypothesis requests
    // proximity and may return streets (which don't index `location`), send a
    // coarse-cell local sub-query alongside the global sub-query and merge.
    const searches: SearchEngineMultiSearchQuery[] = []
    const plan: Array<{ p: typeof searchable[number], indices: number[], rerankProximity: boolean, hinted: boolean, namesOnly?: boolean, partial?: boolean, completed?: boolean, named?: Named, nearest?: ReadonlySet<string> }> = []
    const later = new Map<number, Array<'country' | 'kind'>>()
    const push = (p: typeof searchable[number], cells: readonly number[] | undefined, fullPage = false): number => {
      const idx = searches.length
      const leftOut = this.leftOut(p.engine.h, cells)
      if (leftOut.length) later.set(idx, leftOut)
      const params = this.searchParams(p.engine.h, p.engine.tokens, cells, cutoffMs)
      const limit = fullPage ? Math.max(Number(params.limit ?? 0), this.settings.maxPerPage) : params.limit
      searches.push({ index: collection, ...params, limit, ...(p.hint ? NOT_EXACT : {}) })
      return idx
    }
    for (const p of searchable) {
      // A town is smaller than any cell.
      if (p.h.town !== undefined) {
        plan.push({ p, indices: [push(p, undefined)], rerankProximity: !!p.h.proximity, hinted: !!p.hint })
        continue
      }
      // A bbox narrows every sub-query to the cells it overlaps; the exact
      // edge is the caller's filter, since streets have no indexed geopoint.
      const boxCells = p.h.bbox ? cellsInBbox(p.h.bbox) : undefined
      const nearCells = cellsNear(p.h, boxCells)
      if (nearCells.length) {
        // One full page (`maxPerPage`) costs the engine the same as `perPage` (20) and lets
        // 3+ word queries with 21..50 global matches skip both the near-cell and beside-cell
        // follow-up rounds (#343), and nearby queries with 21..50 cell matches skip `cut`.
        const nearIdx = push(p, nearCells, true)
        const globalIdx = push(p, boxCells, !p.hint && p.engine.tokens.length > 2)
        plan.push({ p, indices: [nearIdx, globalIdx], rerankProximity: true, hinted: !!p.hint })
      }
      else {
        plan.push({ p, indices: [push(p, boxCells)], rerankProximity: !!p.h.proximity && !usesIndexedLocation(p.h.kinds), hinted: !!p.hint })
      }
    }

    const results: SearchEngineMultiSearchResult[] = []
    const ask = async (indices: number[]): Promise<void> => {
      if (!indices.length) return
      const answers = await this.guarded('search', signal => this.askPages(indices.map(i => searches[i]!), signal, options), options.signal)
      indices.forEach((i, n) => { results[i] = answers.results[n]! })
    }
    // `allWith` has asked for the words before a letter or two already.
    searches.forEach((search, i) => {
      const first = firstPages.get(foundBy(search)) ?? firstPages.get(foundBy(search, false))
      if (first) results[i] = first
    })
    // Three words or more are often all of an address, and then a page has every street with them, wherever the point
    // is: `rue de téhéran paris 8e arro` takes the engine 6 ms, and another 110 to look for more near by (#343).
    const byPoint = new Map(plan.filter(({ p, indices, hinted }) => indices.length > 1 && !hinted && p.engine.tokens.length > 2).map(entry => [entry.indices[0]!, entry]))
    await ask(searches.map((_, i) => i).filter(i => !byPoint.has(i) && !results[i]))
    for (const [i, { p, indices }] of byPoint) {
      const all = results[indices[1]!]
      if (!all || all.error || totalHits(all) > all.hits.length || !this.toHits(all.hits as Array<Record<string, any>>, p.h, p.tokens, 1, true).some(isWhole)) continue
      byPoint.delete(i)
      results[i] = { ...all, hits: [], estimatedTotalHits: 0 }
    }
    await ask([...byPoint.keys()])

    // Other kinds or countries took places on a full page (`starbucks`): ask
    // with the filter after all. With this many hits it costs little.
    let outOfTime: { error: unknown } | undefined
    const crowded: number[] = []
    for (const { p, indices } of plan) {
      for (const i of indices) {
        const missing = this.crowdedOut(p.engine.h, later.get(i) ?? [], results[i], i === indices.at(-1))
        const tooFew = p.number && indices.every(n => totalHits(results[n]) < (p.h.limit ?? this.settings.perPage))
        if (!missing.length && !tooFew) continue
        crowded.push(i)
        searches[i] = {
          ...searches[i]!,
          ...(missing.length ? { filter_by: missing.reduce(and, searches[i]!.filter_by as string) } : {}),
          ...(tooFew ? { prefix: this.searchParams(p.h, p.tokens).prefix } : {}),
        }
      }
    }
    if (crowded.length) {
      try {
        const streets = await this.guarded('search', signal => this.askPages(crowded.map(i => searches[i]!), signal, options), options.signal)
        crowded.forEach((i, n) => { results[i] = streets.results[n]! })
      }
      catch (error) {
        // The streets on the first page are still an answer, only not one to keep.
        if (!(error instanceof IndexTimeoutError) && !options.signal?.aborted) throw error
        outOfTime = { error }
      }
    }

    // The engine gives the most important first, so where more streets around the point have the name than a page holds,
    // those of the small towns next to it are not on it: `Marktplatz 6` beside Münsingen listed Ulm (#452). So the names
    // next to the point are read as well, and the nearest of them join. While the last word is being typed (as in
    // `21 rue gambetta`, whole or not) only where they are few: every page costs the engine as much as the first.
    const size = this.settings.maxPerPage
    const nextTo = (point: NonNullable<StreetHypothesis['proximity']>, { filter_by }: SearchEngineMultiSearchQuery): string =>
      String(filter_by).replace(/cell:=\[[^\]]*\]/, `cell:=[${cellsBeside(point).join(',')}]`)
    const earlyNearest = new Map<StreetHypothesis, ReadonlySet<string>>()
    const cut = plan.flatMap((entry) => {
      const { p, indices, hinted } = entry
      const near = indices[0]!
      const read = results[near]
      const total = totalHits(read)
      if (indices.length < 2 || hinted || !p.h.proximity || !read || read.error || total <= (read.hits?.length ?? 0)) return []
      if (p.h.prefix !== false && total > size * MAX_QUICK_PAGES) return []
      // With the town among the words, no name has them all.
      const names: StreetHypothesis = { ...p.engine.h, fields: nameFields(p.h), typos: false, dropTokens: false }
      if (!names.fields!.length || !this.toHits(read.hits as Array<Record<string, any>>, names, p.engine.tokens, 1, true).some(isWhole)) return []
      const { query_by, query_by_weights, prefix, num_typos, drop_tokens_threshold } = this.searchParams(names, p.engine.tokens)
      const filter_by = nextTo(p.h.proximity, searches[near]!)
      return [{ entry, near, read, point: p.h.proximity, search: { ...searches[near]!, query_by, query_by_weights, prefix, num_typos, drop_tokens_threshold, filter_by, limit: size } }]
    })
    const besidePoint = [
      ...cut.map(({ entry, near, read, point, search }) => ({
        point,
        search,
        known: read.hits as Array<Record<string, any>>,
        isWanted: ({ kind, country }: StreetDocument) => (!entry.p.h.kinds?.length || entry.p.h.kinds.includes(kind)) && (!entry.p.h.countries?.length || entry.p.h.countries.includes(country)),
        join: (nearest: ReadonlySet<string>, more: Array<Record<string, any>>) => {
          entry.nearest = nearest
          results[near] = { ...read, hits: [...read.hits!, ...more] } as SearchEngineMultiSearchResult
        },
      })),
      ...[...earlyCut].map(([h, { search, isWanted }]) => ({
        point: h.proximity!,
        search: { ...search, filter_by: nextTo(h.proximity!, search), limit: size },
        known: early.get(h)!.flatMap(page => page.hits as Array<Record<string, any>>),
        isWanted,
        join: (nearest: ReadonlySet<string>, more: Array<Record<string, any>>) => {
          earlyNearest.set(h, nearest)
          early.set(h, [...early.get(h)!, { ...early.get(h)![0]!, hits: more } as SearchEngineMultiSearchResult])
        },
      })),
    ]
    if (besidePoint.length) {
      try {
        const pagesOf = (asked: SearchEngineMultiSearchQuery[]) => this.guarded('search', signal => this.askPages(asked, signal, options), options.signal)
        const beside = (await pagesOf(besidePoint.map(({ search }) => search))).results.map(page => [page])
        const rest = besidePoint.flatMap(({ search }, n) => Array.from({ length: Math.max(0, Math.min(MAX_QUICK_PAGES, Math.ceil(totalHits(beside[n]![0]) / size)) - 1) }, (_, page) => ({ n, search: { ...search, offset: (page + 1) * size } })))
        if (rest.length) (await pagesOf(rest.map(({ search }) => search))).results.forEach((page, i) => beside[rest[i]!.n]!.push(page))
        besidePoint.forEach(({ point, known, isWanted, join }, n) => {
          const read = new Set(known.map(hit => hit.id))
          const nearest = beside[n]!.flatMap(page => (page?.hits ?? []) as Array<Record<string, any>>)
            .map(hit => ({ hit, document: fromEngine(hit) }))
            .filter(({ document }) => isWanted(document))
            .map(({ hit, document }) => ({ hit, meters: haversineMeters(point, document.location) }))
            .sort((a, b) => a.meters - b.meters)
            .slice(0, NEAREST)
            .map(({ hit }) => hit)
          join(new Set(nearest.map(hit => String(hit.id))), nearest.filter(hit => !read.has(hit.id)))
        })
      }
      catch (error) {
        // The most important ones around are still an answer, only not one to keep.
        if (!(error instanceof IndexTimeoutError) && !options.signal?.aborted) throw error
        outOfTime = { error }
      }
    }

    // Nothing has all the words, and the engine was not to drop them.
    const shorter = plan.flatMap((entry) => {
      const { h, tokens } = entry.p.engine
      return h.dropTokens && leastKept(tokens) > 1 && entry.indices.every(i => !results[i]?.error && totalHits(results[i]) === 0)
        ? entry.indices.map(i => ({ i, asked: withoutLast(searches[i]!, h, tokens, later.get(i) ?? []) })).filter(({ asked }) => asked.length)
        : []
    })
    if (shorter.length) {
      try {
        const answers = await this.guarded('search', signal => this.askPages(shorter.flatMap(({ asked }) => asked), signal, options), options.signal)
        for (const { i, asked } of shorter) {
          const own = answers.results.splice(0, asked.length)
          results[i] = own.find(result => result.error || totalHits(result) > 0) ?? results[i]!
        }
      }
      catch (error) {
        if (!(error instanceof IndexTimeoutError) && !options.signal?.aborted) throw error
        outOfTime = { error }
      }
    }

    // The words before a trailing letter matched more than one page: up to
    // `letterHintPages` pages, fetch the rest and look through them all. Past
    // that ("28th s": thousands of streets are called 28th), the first page is
    // enough when it fills the answer with names the letter starts a word of,
    // as it often does for the letters people type most ("s" for street, "a"
    // for avenue). If not ("west k"), the engine looks for the letter itself,
    // as a filter: a page of a word this common costs as much as the first, and
    // three more of them left no time for an answer (#262).
    const enoughFor = ({ p }: typeof plan[number]): number => Math.min(p.h.limit ?? this.settings.perPage, this.settings.letterHintEnough)
    const namesWith = (entry: typeof plan[number], result: (typeof results)[number] | undefined): number => {
      const { h, tokens, hint } = entry.p
      return this.toHits((result?.hits ?? []) as Array<Record<string, any>>, h, tokens, 1, false)
        .filter(hit => !hit.droppedTokens && hit.matchedFields !== undefined && startsAWord(hit.document, nameFields(h), hint!, tokens.slice(0, -1)))
        .length
    }
    const hasEnough = (entry: typeof plan[number], i: number): boolean => namesWith(entry, results[i]) >= enoughFor(entry)
    const fillsAnswer = (entry: typeof plan[number], i: number): boolean => totalHits(results[i]) <= (results[i]?.hits?.length ?? 0) || hasEnough(entry, i)
    // Enough around the point are an answer, beside the country's first page (#343).
    const isAnswered = (entry: typeof plan[number]): boolean => (entry.indices.length > 1 && hasEnough(entry, entry.indices[0]!)) || entry.indices.every(i => fillsAnswer(entry, i))
    const prefixFields = (h: StreetHypothesis): Array<typeof PREFIX_FIELDS[number]> => PREFIX_FIELDS.filter(f => !h.fields || h.fields.includes(f))
    const depth = this.settings.letterHintDepth
    type Asked = { i: number, search: SearchEngineMultiSearchQuery, more?: (r: (typeof results)[number]) => Asked[] }
    const followUps: Array<{ search: SearchEngineMultiSearchQuery, apply: (r: (typeof results)[number]) => void, more?: (r: (typeof results)[number]) => Asked[] }> = []
    const add = (i: number, search: SearchEngineMultiSearchQuery, more?: (r: (typeof results)[number]) => Asked[]): void => {
      followUps.push({
        search,
        ...(more ? { more } : {}),
        apply: (r) => {
          const base = results[i]
          if (!base || base.error || r.error)
            throw new Error(`Typesense search failed: ${r.error?.message ?? 'no result'}`)
          // A page of other fields may have the same streets, and `fillsAnswer` counts them.
          const known = new Set((base.hits as Array<Record<string, any>>).map(hit => String(hit.id)))
          results[i] = { ...base, hits: [...base.hits, ...(r.hits as Array<Record<string, any>>).filter(hit => !known.has(String(hit.id)))] }
        },
      })
    }
    const unsettled: typeof plan = []
    for (const entry of plan) {
      if (!entry.hinted) continue
      const found = Math.max(...entry.indices.map(i => totalHits(results[i])))
      if (found <= depth) continue
      if (found > depth * this.settings.letterHintPages) {
        entry.namesOnly = isAnswered(entry)
        if (entry.namesOnly) continue
        // Every street found has the letter already, in a word typed before it: a filter leaves them all, so more are read.
        if (entry.p.engine.tokens.some(word => word.startsWith(entry.p.hint!))) {
          for (const i of entry.indices.filter(i => !fillsAnswer(entry, i))) {
            for (let page = 2; page <= this.settings.letterHintPages; page++)
              add(i, { ...searches[i]!, offset: (page - 1) * depth })
          }
          unsettled.push(entry)
          continue
        }
        const letter = prefixFilter(entry.p.hint!, prefixFields(entry.p.h))
        for (const i of entry.indices.filter(i => !fillsAnswer(entry, i))) {
          const search = searches[i]!
          const filtered = {
            ...search,
            filter_by: and(search.filter_by, letter),
            // As many words as the search tries itself: its default is 4, and 1,024 took 6 to 14 s at 6M documents.
            max_filter_by_candidates: this.settings.maxCandidates,
          }
          // Where few records have a word begun with two letters, Typesense lists all that pass the filters beside it too:
          // every street of the United States for `reno nv`, 420 ms. So those are left out, unless others fill the page.
          const beside = String(search.filter_by ?? '').split(' && ')
          const others = (['country', 'kind'] as const).filter(field => beside.some(filter => filter.startsWith(`${field}:`)))
          // With the words found as typed, no other spelling is needed where the letters' few records are all elsewhere (`elko nv`).
          const { h, tokens } = entry.p.engine
          const spelled = this.toHits((results[i]?.hits ?? []) as Array<Record<string, any>>, h, tokens, 1, true).some(isWhole)
          const withLetter: Asked = entry.p.hint!.length > 1 && others.length === beside.length
            ? {
                i,
                search: { ...filtered, filter_by: letter },
                more: result => this.crowdedOut(h, others, result, !spelled).length ? [{ i, search: filtered }] : [],
              }
            : { i, search: filtered }
          // The page may be full of the streets of a town with that word (Oak Park for "oak s"), so the names are
          // looked through before the filter, which takes near a point up to a second (#343). Then three more pages
          // of them, where one is quick and has its share: for "rue d" in Canada 60 ms each, and the filter 525.
          const { query_by, query_by_weights, prefix, num_typos, drop_tokens_threshold } = this.namesPage(entry.p.h, entry.p.engine.tokens)
          const names = { ...search, query_by, query_by_weights, prefix, num_typos, drop_tokens_threshold }
          const asTyped = (): Asked[] => fillsAnswer(entry, i) || isAnswered(entry) ? [] : [withLetter]
          const deeper = (first: (typeof results)[number]): Asked[] => {
            if (first.error || totalHits(first) <= depth || first.processingTimeMs > this.settings.letterHintPageMs || Number(search.limit) !== depth
              || namesWith(entry, first) * this.settings.letterHintPages < enoughFor(entry)) return asTyped()
            const count = Math.min(this.settings.letterHintPages, Math.ceil(totalHits(first) / depth)) - 1
            // Once, after the last of them.
            return asTyped().length ? Array.from({ length: count }, (_, page) => ({ i, search: { ...names, offset: (page + 1) * depth }, ...(page === count - 1 ? { more: asTyped } : {}) })) : []
          }
          // `namesFirst` looked through them already, but for a point near which it had to look too.
          if (search.query_by === query_by || !query_by || (looked.has(entry.p.h) && entry.indices.length === 1)) add(i, withLetter.search, withLetter.more)
          else add(i, names, deeper)
        }
      }
      else {
        for (const i of entry.indices) {
          for (let page = 2; page <= Math.ceil(totalHits(results[i]) / depth); page++)
            add(i, { ...searches[i]!, offset: (page - 1) * depth })
        }
      }
      unsettled.push(entry)
    }
    // No street has every word. The engine tries only the `maxCandidates` most
    // common words that start with the one still being typed, over all fields
    // together: for "srebrna warszaw" those are streets called Warszawska, never
    // the city. As a filter that word gets as many in each field, so the words
    // before it are searched beside it. Not when dropping words found nothing:
    // then no street has the words before it.
    if (!plan.some(entry => entry.hinted || entry.indices.some(i =>
      this.toHits((results[i]?.hits ?? []) as Array<Record<string, any>>, entry.p.h, entry.p.tokens, 1, false).some(hit => !hit.droppedTokens)))) {
      for (const entry of plan) {
        const { h, tokens } = entry.p
        if (h.prefix === false || tokens.length < 2) continue
        entry.completed = true
        const indices = entry.indices.filter(i => !h.dropTokens || totalHits(results[i]) > 0)
        if (!indices.length) continue
        const word = prefixFilter(tokens[tokens.length - 1]!, prefixFields(h))
        const completing = (i: number, filter: string): SearchEngineMultiSearchQuery => ({
          ...searches[i]!,
          q: tokens.slice(0, -1).join(' '),
          prefix: 'false',
          drop_tokens_threshold: 0,
          filter_by: filter,
          max_filter_by_candidates: this.settings.maxCandidates,
        })
        const all = (i: number): SearchEngineMultiSearchQuery => completing(i, and(searches[i]!.filter_by, word))
        if (h.categories?.length) {
          for (const i of indices) add(i, all(i))
          continue
        }
        // The word is a filter that fits few, so it is the only one (`leftOut`), unless more have it than a page.
        const i = indices.at(-1)!
        const others: Array<'country' | 'kind'> = [...(h.countries?.length ? ['country' as const] : []), ...(h.kinds?.length ? ['kind' as const] : [])]
        const limit = Math.max(Number(searches[i]!.limit ?? 0), this.settings.maxPerPage)
        add(i, { ...completing(i, word), limit }, result => totalHits(result) > (result.hits?.length ?? 0) && (h.proximity || h.bbox || this.crowdedOut(h, others, result).length)
          ? indices.map(i => ({ i, search: all(i) }))
          : [])
      }
    }
    if (followUps.length) {
      try {
        for (let asked = followUps.splice(0); asked.length; asked = followUps.splice(0)) {
          const again = await this.guarded('search', signal => this.askPages(asked.map(f => f.search), signal, options), options.signal)
          asked.forEach((f, n) => f.apply(again.results[n]!))
          asked.forEach((f, n) => f.more?.(again.results[n]!).forEach(({ i, search, more }) => add(i, search, more)))
        }
        for (const entry of unsettled)
          entry.namesOnly = entry.indices.some(i => totalHits(results[i]) > depth * this.settings.letterHintPages) && isAnswered(entry)
      }
      catch (error) {
        // Out of time (#262): the first page may hold matches, so those are the
        // answer. Below, the error is thrown after all when it holds none.
        if (!(error instanceof IndexTimeoutError) && !options.signal?.aborted) throw error
        outOfTime = { error }
        for (const entry of unsettled) entry.partial = true
      }
    }

    for (const p of asked) {
      const found = early.get(p.h)
      if (found)
        plan.push({ p: { ...p, hint: begunWord(p.tokens, true) }, indices: found.map(result => results.push(result) - 1), rerankProximity: !!p.h.proximity, hinted: true, namesOnly: true, nearest: earlyNearest.get(p.h) })
      const all = known.get(p.h)
      if (all)
        plan.push({ p: { ...p, hint: undefined }, indices: all.pages.map(result => results.push(result) - 1), rerankProximity: !!p.h.proximity, hinted: false, completed: true, named: all })
    }

    // Normalize textMatch across ALL hypotheses together so a weak match in one
    // hypothesis does not receive textScore = 1.0 and tie a strong match in another.
    let globalBest = 1
    for (const result of results) {
      if (!result || result.error) throw new Error(`Typesense search failed: ${result?.error?.message ?? 'no result'}`)
      for (const hit of result.hits as Array<Record<string, any>>) {
        const tm = Number(hit._meta?.textMatch ?? 0)
        if (tm > globalBest) globalBest = tm
      }
    }

    const byHypothesis = new Map(nearby)
    for (const entry of plan) {
      const merged = new Map<string, Record<string, any>>()
      for (const idx of entry.indices) {
        for (const rawHit of results[idx]!.hits as Array<Record<string, any>>) {
          const id = String(rawHit.id)
          const existing = merged.get(id)
          if (!existing || Number(rawHit._meta?.textMatch ?? 0) > Number(existing._meta?.textMatch ?? 0))
            merged.set(id, rawHit)
        }
      }
      // The nearest streets stay, however many more important ones there are.
      const limit = entry.p.h.limit ?? this.settings.perPage
      const first = (of: StreetHit[]): StreetHit[] => of.length > limit ? of.filter((hit, i) => i < limit || entry.nearest?.has(hit.document.id)) : of
      let hits = this.toHits([...merged.values()], entry.p.h, entry.p.tokens, globalBest, options.explain === true)
      if (entry.hinted) {
        // As Typesense does with every token typed: only the hits that match
        // them all, or, when none does and tokens may be dropped, the rest.
        const letter = entry.p.hint!
        const fields = prefixFields(entry.p.h)
        // In a word not typed yet, or where none has one, in any.
        const having = (of: readonly StreetHit[], fields: readonly (typeof PREFIX_FIELDS)[number][]): StreetHit[] => {
          const other = of.filter(hit => startsAWord(hit.document, fields, letter, entry.p.tokens.slice(0, -1)))
          return other.length ? other : of.filter(hit => startsAWord(hit.document, fields, letter))
        }
        const full = having(hits.filter(hit => !hit.droppedTokens && hit.matchedFields !== undefined), fields)
        // Out of time, nobody knows that none does.
        hits = full.length || !entry.p.h.dropTokens || entry.partial ? full : hits
        // Names with the letter fill the answer, so a street that only borrows it from its
        // town ("9th Avenue, Sacramento" for "9th s") is left out: ranking would mix it in.
        if (entry.namesOnly)
          hits = having(hits, nameFields(entry.p.h))
        hits = first(hits)
      }
      // Only the words before the last were searched for, and `allNamed` or `allWith` saw whether some have it too.
      if (entry.named)
        hits = hits.filter(entry.named.none ? hit => !!hit.droppedTokens : entry.named.misspelt ? isNear : isWhole)
      const last = entry.p.tokens.at(-1) ?? ''
      if (entry.named && !entry.named.none && last.length <= 2) {
        // As above: in a word not typed yet, where one has it.
        const other = hits.filter(hit => startsAWord(hit.document, prefixFields(entry.p.h), last, entry.p.tokens.slice(0, -1)))
        if (other.length) hits = other
      }
      if (entry.completed) {
        const full = hits.filter(hit => !hit.droppedTokens)
        if (full.length) hits = full
      }
      if (entry.rerankProximity && entry.p.h.proximity) {
        hits.sort((a, b) => compareHits(a, b, this.settings.buckets))
        hits = first(hits)
      }
      if (entry.completed || entry.indices.some(i => later.has(i))) hits = first(hits)
      // The towns keep their places: far from the point, the streets near it would take them.
      const towns = begun.get(entry.p.h) ?? []
      const ids = new Set(towns.map(hit => hit.document.id))
      byHypothesis.set(entry.p.h, towns.length ? first([...towns, ...hits.filter(hit => !ids.has(hit.document.id))]) : hits)
    }
    if (outOfTime) {
      if (![...byHypothesis.values()].some(hits => hits.length)) throw outOfTime.error
      options.onPartial?.()
    }
    return hypotheses.map(h => byHypothesis.get(h) ?? [])
  }

  private toHits(hits: Array<Record<string, any>>, h: StreetHypothesis, tokens: string[], best: number, explain: boolean): StreetHit[] {
    const fields = h.fields ?? STREET_FIELDS
    const prefix = h.prefix ?? true
    const out: StreetHit[] = []
    for (const hit of hits) {
      const _meta = hit._meta
      const document = fromEngine(hit)
      if (h.town !== undefined && !isInTown(document, h.town)) continue
      // Not all of these are asked for (`leftOut`).
      if (h.countries?.length && !h.countries.includes(document.country)) continue
      if (h.kinds?.length && !h.kinds.includes(document.kind)) continue
      // Fast path: Typesense's `text_match_info` tells us when every token
      // matched with zero typos (typo_prefix_score === 0 for exact, or <= 1
      // when prefix is enabled and all tokens matched). Otherwise compute the
      // contract's exact typo & dropped-token counts.
      const tmi = _meta?.textMatchInfo as { tokens_matched?: number, typo_prefix_score?: number, num_tokens_dropped?: number } | undefined
      let dropped = 0
      let match: { typos: number, fields: StreetField[] } | null = null
      let typos: number | null
      if (
        !explain
        && tmi
        && Number(tmi.tokens_matched) === tokens.length
        && Number(tmi.num_tokens_dropped ?? 0) === 0
        && (Number(tmi.typo_prefix_score) === 0 || (prefix && Number(tmi.typo_prefix_score) === 1))
      ) {
        typos = 0
      }
      else {
        match = tokenMatch(document, tokens, fields, prefix, h.shortTypos)
        while (match === null && h.dropTokens && dropped < tokens.length - 1) {
          dropped++
          match = tokenMatch(document, tokens.slice(0, tokens.length - dropped), fields, false, h.shortTypos)
        }
        // Typesense 30.2 goes on dropping words from the left once dropping
        // from the right leaves one that matches nothing, which the contract
        // never does ("main avenue albany" found Mountain Avenue by "avenue
        // albany", #224). Such a hit has the words left after dropping from
        // the left and not those left after dropping from the right.
        if (match === null && isLeftDropped(document, tokens, Number(tmi?.num_tokens_dropped ?? 0), fields, prefix))
          continue
        typos = match?.typos ?? null
      }
      const distanceMeters = _meta?.geoDistanceMeters?.location !== undefined
        ? Number(_meta.geoDistanceMeters.location)
        : (h.proximity ? haversineMeters(h.proximity, document.location) : undefined)
      out.push({
        document,
        textScore: Math.min(1, Number(_meta?.textMatch ?? 0) / best) * ((tokens.length - dropped) / tokens.length),
        typos: typos ?? 0,
        ...(match ? { matchedFields: match.fields } : {}),
        ...(dropped ? { droppedTokens: dropped } : {}),
        ...(distanceMeters !== undefined ? { distanceMeters } : {}),
      })
    }
    return out
  }

  async get(ids: readonly string[], options: SearchOptions = {}): Promise<StreetDocument[]> {
    const collection = this.requireActive()
    if (!ids.length) return []
    const { results } = await this.guarded('get', signal => this.askPages([{
      index: collection,
      q: '*',
      query_by: 'name',
      exclude_fields: 'cell,town',
      limit: ids.length,
      filter_by: `id:=[${ids.map(id => `\`${id}\``).join(',')}]`,
    }], signal, options), options.signal)
    const result = results[0]
    if (!result || result.error) throw new Error(`Typesense get failed: ${result?.error?.message ?? 'no result'}`)
    const byId = new Map<string, StreetDocument>()
    for (const hit of result.hits as Array<Record<string, any>>)
      byId.set(String(hit.id), fromEngine(hit))
    return ids.map(id => byId.get(id)).filter((d): d is StreetDocument => !!d)
  }

  async nearest(query: NearestQuery, options: SearchOptions = {}): Promise<StreetHit[]> {
    const collection = this.requireActive()
    const limit = query.limit ?? 5
    // Streets have no indexed location (`streetsByDistance`): asked for alone there is nothing to look for.
    const kinds = query.kinds?.filter(kind => kind !== 'street')
    if (query.kinds?.length && !kinds?.length) return []
    const filters: string[] = [kinds?.length ? listFilter('kind', kinds) : 'kind:!=street']
    if (query.countries?.length) filters.push(listFilter('country', query.countries))
    if (query.categories?.length) filters.push(listFilter('categories', query.categories))

    const { results } = await this.guarded('nearest', signal => this.askPages([{
      index: collection,
      q: '*',
      query_by: 'name',
      exclude_fields: 'cell,town',
      limit,
      sort_by: `location(${query.point.lat}, ${query.point.lng}):asc,importance:desc`,
      filter_by: [
        ...filters,
        ...(query.maxMeters !== undefined ? [`location:(${query.point.lat}, ${query.point.lng}, ${query.maxMeters / 1000} km)`] : []),
      ].join(' && '),
    }], signal, options), options.signal)
    const result = results[0]
    if (!result || result.error) throw new Error(`Typesense nearest failed: ${result?.error?.message ?? 'no result'}`)
    return (result.hits as Array<Record<string, any>>).map(hit => ({
      document: fromEngine(hit),
      textScore: 0,
      typos: 0,
      distanceMeters: Number(hit._meta?.geoDistanceMeters?.location ?? 0),
    }))
  }

  async largestTowns(countries: readonly string[], limit: number): Promise<StreetDocument[]> {
    const collection = this.requireActive()
    const towns: StreetDocument[] = []
    // A few countries at a time: nobody waits for this, and the engine answers searches meanwhile.
    for (let i = 0; i < countries.length; i += TOWN_COUNTRIES_AT_ONCE) {
      const { results } = await this.guarded('largest towns', signal => this.askPages(countries.slice(i, i + TOWN_COUNTRIES_AT_ONCE).map(country => ({
        index: collection,
        q: '*',
        query_by: 'name',
        exclude_fields: 'cell,town',
        limit,
        sort_by: 'importance:desc',
        filter_by: [listFilter('kind', ['place']), listFilter('country', [country])].join(' && '),
      })), signal), undefined, UPKEEP_TIMEOUT_MS)
      for (const result of results) {
        if (result.error) throw new Error(`Typesense largest towns failed: ${result.error.message}`)
        for (const hit of result.hits as Array<Record<string, any>>) towns.push(fromEngine(hit))
      }
    }
    return towns
  }

  async health(): Promise<IndexHealth> {
    const h = await this.driver.health({ timeoutMs: this.settings.timeoutMs }).catch(error => ({ ok: false, loading: false, detail: String(error) }))
    return {
      ok: h.ok,
      ready: h.ok && this.active !== null,
      ...(h.loading ? { loading: true } : {}),
      detail: h.ok ? (this.active ? `release ${this.active}` : 'no active release') : (h.detail ?? 'unreachable'),
    }
  }

  async stats(): Promise<IndexStats> {
    const indexes = (await this.guarded('stats', () => this.driver.metrics())).indexes ?? []
    const releases = indexes.filter(i => i.name.startsWith(COLLECTION_PREFIX))
      .map(i => releaseOfCollection(i.name) ?? i.name.slice(COLLECTION_PREFIX.length)).sort()
    const active = this.active ? indexes.find(i => i.name === collectionName(this.active!)) : undefined
    return { activeRelease: this.active, releases, documents: active?.documents ?? 0 }
  }

  /** Whether the engine has the collection. Only a 404 says it has not: one that is loading or down does not know. */
  private async exists(name: string): Promise<boolean> {
    try {
      await this.driver.getIndex(name)
      return true
    }
    catch (error) {
      if ((error as { status?: number })?.status === 404)
        return false
      throw error
    }
  }

  async createRelease(release: string): Promise<void> {
    const name = collectionName(release)
    if (await this.guarded('createRelease', () => this.exists(name), undefined, UPKEEP_TIMEOUT_MS))
      throw new Error(`Release ${release} already exists`)
    await this.guarded('createRelease', async () => { await this.driver.createIndex(name, { schema: STREET_COLLECTION_SCHEMA }) }, undefined, UPKEEP_TIMEOUT_MS)
  }

  async import(release: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>): Promise<ImportResult> {
    if (release === this.active) throw new Error(`Release ${release} is active; import into a new release`)
    const name = collectionName(release)
    const source = (async function* () { for await (const d of documents) yield toEngine(d) })()
    const result = await this.driver.importDocuments(name, source, { action: 'create' })
    return { imported: result.imported, failed: result.failed, errors: result.failureSample.map(f => String((f as { error?: unknown }).error ?? f)) }
  }

  async activate(release: string): Promise<void> {
    if (!(await this.guarded('activate', () => this.exists(collectionName(release)))))
      throw new Error(`Release ${release} does not exist`)
    this.active = release
  }

  /**
   * Resolves once the engine no longer holds the release. Typesense works on
   * a full release for longer than the driver waits for the answer, and
   * carries on after the connection is gone, so a drop that got no answer is
   * watched until the collection has left the engine's list.
   */
  async drop(release: string): Promise<void> {
    if (release === this.active) throw new Error(`Release ${release} is active and cannot be dropped`)
    await this.guarded('drop', async (signal) => {
      const name = collectionName(release)
      const legacy = legacyCollection(release)
      const target = !(await this.exists(name)) && await this.exists(legacy) ? legacy : name
      try {
        await this.driver.deleteIndex(target)
      }
      catch (error) {
        if ((error as Error)?.name !== 'TimeoutError') throw error
        while (await this.holds(target)) {
          signal.throwIfAborted()
          await Bun.sleep(DROP_POLL_MS)
        }
      }
    }, undefined, UPKEEP_TIMEOUT_MS)
  }

  /** Whether the engine lists the collection. No answer means it may: a busy engine is not an empty one. */
  private async holds(name: string): Promise<boolean> {
    try {
      return ((await this.driver.metrics()).indexes ?? []).some(index => index.name === name)
    }
    catch {
      return true
    }
  }

  /** Reads `release`'s collection; whether it exists is checked by whoever pins it (the release swap checks first). */
  pin(release: string): TypesenseStreetIndex {
    return new TypesenseStreetIndex(this.driver, { release })
  }

  private requireActive(): string {
    if (!this.active) throw new IndexUnavailableError()
    return collectionName(this.active)
  }
}
