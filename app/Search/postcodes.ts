/**
 * Postcode lookups (#156): one postcode of a country, whatever its spacing or
 * case, answered from the area document in Tier 1 or, for a full unit
 * postcode (UK, Canada, Netherlands, Ireland, Portugal), from the `postcode`
 * table of the country's Tier 2 store (#30).
 *
 * Used by `GET /v1/postcodes/{country}/{code}`, by suggest when the query is
 * a full unit postcode or `types=postcode` is asked for, and by retrieve for
 * the unit ids suggest hands out.
 */

import type { PostcodeAddressLookup, PostcodeLookup } from './AddressStore'
import type { ResultCandidate } from './format'
import type { GeocodingResult } from './types'
import type { LatLng, StreetDocument, StreetIndex } from './StreetIndex'
import { canonicalPostcode, postcodeArea, postcodeId, postcodeLevel } from '../Data/Postcodes'
import { POSTCODE_PATTERNS } from '../Data/PostcodePatterns'
import { ApiError } from '../Support/ApiError'
import { encodeFeatureId } from './FeatureId'
import { formatResults } from './format'
import { toDegrees } from './tier2/codec'

export interface PostcodeStore {
  lookupPostcode: (code: string, country: string) => Promise<PostcodeLookup>
  /** A page of the addresses on a unit postcode (`include=addresses`). */
  lookupPostcodeAddresses: (code: string, country: string, page: { limit: number, offset: number }) => Promise<PostcodeAddressLookup>
}

export interface PostcodeDeps {
  index: StreetIndex
  store?: Partial<PostcodeStore> | null
}

/** A postcode as read in one country. */
export interface PostcodeInput {
  country: string
  /** Compact, lower case. */
  code: string
  /** The area it belongs to, compact, lower case: the code itself where the country has no unit postcodes. */
  area: string
  /** A full unit postcode, kept in Tier 2. */
  unit: boolean
}

const alnum = (raw: string): string => raw.replace(/[^0-9a-z]/gi, '').toLowerCase()

/**
 * How `raw` reads as a postcode of `country`: a full code (a unit where the
 * country has unit postcodes), or an area code alone (`SW1A`, `K1A`,
 * `1012`). Null when it is neither.
 */
export function readPostcode(country: string, raw: string): PostcodeInput | null {
  const cc = country.toUpperCase()
  const level = postcodeLevel(cc)
  if (level === 'none') return null
  const compact = alnum(raw)
  const code = canonicalPostcode(cc, compact)
  if (code) return { country: cc, code, area: postcodeArea(cc, code), unit: level === 'unit' }
  const pattern = POSTCODE_PATTERNS[cc]!
  if (level === 'unit' && pattern.parts) {
    for (const candidate of [compact, ...pattern.prefixes.filter(p => compact.startsWith(p)).map(p => compact.slice(p.length))]) {
      if (candidate && pattern.parts[0].test(candidate)) return { country: cc, code: candidate, area: candidate, unit: false }
    }
  }
  return null
}

/** The display form of a compact code: formatted when it is a full code, upper case otherwise (`SW1A`). */
export function postcodeDisplay(country: string, code: string): string {
  const pattern = POSTCODE_PATTERNS[country.toUpperCase()]
  return pattern?.full.test(code) ? pattern.format(code) : code.toUpperCase()
}

/** One postcode as the API reports it. */
export interface PostcodeRecord {
  /** Public id (#58): the area document, plus the unit for a unit postcode. */
  id: string
  country: string
  level: 'unit' | 'area'
  /** Display form: `SW1A 2AA`, `75008`. */
  postcode: string
  /** Display form of the area: `SW1A`; the postcode itself for an area. */
  area: string
  center: LatLng
  /** `[west, south, east, north]` of its addresses. */
  bbox: [number, number, number, number] | null
  addresses: number
  /** Display names, most addresses first. */
  localities: string[]
  region: string | null
  source: string
  /** The postcode as a Tier 1 document, for the result formatter. */
  document: StreetDocument
}

function fromArea(input: PostcodeInput, doc: StreetDocument): PostcodeRecord {
  const display = postcodeDisplay(input.country, input.area)
  const localities = doc.display?.localities?.length ? doc.display.localities : doc.display?.locality ? [doc.display.locality] : []
  return {
    id: encodeFeatureId({ kind: 'postcode', id: doc.id }),
    country: input.country,
    level: 'area',
    postcode: display,
    area: display,
    center: doc.location,
    bbox: doc.bbox ?? null,
    addresses: doc.addresses ?? 0,
    localities,
    region: doc.display?.region || null,
    source: doc.source ?? 'mapshq',
    document: doc,
  }
}

const numberOf = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : Number(v))
const textOf = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

function fromUnit(input: PostcodeInput, row: Record<string, unknown>, area: StreetDocument | undefined): PostcodeRecord {
  const areaId = area?.id ?? postcodeId(input.country, input.area)
  const display = postcodeDisplay(input.country, input.code)
  const center = { lat: numberOf(row.lat), lng: numberOf(row.lon) }
  const bbox: [number, number, number, number] = [numberOf(row.min_lon), numberOf(row.min_lat), numberOf(row.max_lon), numberOf(row.max_lat)]
  const locality = textOf(row.locality) ?? area?.display?.locality ?? null
  const region = textOf(row.region) ?? (area?.display?.region || null)
  const addresses = numberOf(row.addresses)
  const source = textOf(row.source) ?? area?.source ?? 'mapshq'
  const document: StreetDocument = {
    id: areaId,
    kind: 'postcode',
    name: input.code,
    locality: area?.locality ?? [],
    ...(area?.region ? { region: area.region } : {}),
    postcodes: [input.code],
    country: input.country,
    location: center,
    importance: area?.importance ?? 0,
    display: { street: display, ...(locality ? { locality } : {}), ...(region ? { region } : {}), postcode: display },
    bbox,
    addresses,
    source,
  }
  return {
    id: encodeFeatureId({ kind: 'postcode', id: areaId, postcode: input.code.toUpperCase() }),
    country: input.country,
    level: 'unit',
    postcode: display,
    area: postcodeDisplay(input.country, input.area),
    center,
    bbox,
    addresses,
    localities: locality ? [locality] : [],
    region,
    source,
    document,
  }
}

/**
 * The postcode `input` names, or null when the data has no such postcode.
 * A unit postcode needs the Tier 2 store: when it cannot answer, the lookup
 * is `unavailable` (503), never a false 404.
 */
export async function findPostcode(input: PostcodeInput, deps: PostcodeDeps): Promise<PostcodeRecord | null> {
  const [doc] = await deps.index.get([postcodeId(input.country, input.area)])
  const area = doc?.kind === 'postcode' && doc.country === input.country ? doc : undefined
  if (!input.unit)
    return area ? fromArea(input, area) : null
  if (!deps.store?.lookupPostcode)
    throw new ApiError('unavailable', 'Unit postcodes are served from the address store, which is not available', { retryAfter: 5 })
  const lookup = await deps.store.lookupPostcode(input.code.toUpperCase(), input.country)
  if (lookup.status !== 'ok')
    throw new ApiError('unavailable', 'The address store did not answer', { retryAfter: 1 })
  return lookup.hit ? fromUnit(input, lookup.hit.row, area) : null
}

/** A unit postcode's area id and code, as a unit id carries them, back to the record. */
export async function findUnitById(areaId: string, unit: string, deps: PostcodeDeps): Promise<PostcodeRecord | null> {
  const [area] = await deps.index.get([areaId])
  if (area?.kind !== 'postcode') return null
  const input = readPostcode(area.country, unit)
  if (!input?.unit || postcodeId(input.country, input.area) !== area.id) return null
  return findPostcode(input, deps)
}

/** A postcode record as a result candidate for the formatter. */
export function postcodeCandidate(record: PostcodeRecord, relevance = 1): ResultCandidate {
  return {
    document: record.document,
    id: record.id,
    source: record.source,
    relevance,
    ...(record.level === 'unit' ? { location: record.center, bbox: record.bbox ?? undefined, accuracy: 'centroid' as const } : {}),
  }
}

/** Countries whose full unit postcodes `q` could be, among `countries` (every unit country when absent). */
export function unitPostcodeReadings(q: string, countries?: readonly string[]): PostcodeInput[] {
  const scope = countries?.length ? countries.map(c => c.toUpperCase()) : Object.keys(POSTCODE_PATTERNS)
  const out: PostcodeInput[] = []
  for (const country of scope) {
    if (postcodeLevel(country) !== 'unit') continue
    const input = readPostcode(country, q)
    if (input?.unit) out.push(input)
  }
  return out
}

/**
 * The whole area codes `q` is in the countries asked, for suggest to show
 * first (#26): `EH2` is a complete district even though `EH21` to `EH26`
 * start with it, and a prefix match would rank the larger ones above it. Only
 * codes with letters and digits (`EH2`, `K1A`, `D02`), which no address is
 * typed as; a digits-only area (`1012`, `1000`) may be the start of a house
 * number, so ranking decides it.
 */
export function areaPostcodeReadings(q: string, countries?: readonly string[]): PostcodeInput[] {
  const scope = countries?.length ? countries.map(c => c.toUpperCase()) : Object.keys(POSTCODE_PATTERNS)
  const out: PostcodeInput[] = []
  for (const country of scope) {
    if (postcodeLevel(country) !== 'unit') continue
    const input = readPostcode(country, q)
    if (input && !input.unit && /[a-z]/.test(input.code) && /\d/.test(input.code)) out.push(input)
  }
  return out
}

/**
 * The area text to search for while a postcode is being typed (`types=postcode`):
 * for a country with unit postcodes, the part of the code that names the area,
 * so `SW1A 2` finds `SW1A`; elsewhere the code so far, matched as a prefix. Empty
 * when `q` could not be the start of a postcode of the country.
 */
export function postcodeAreaPrefix(country: string, q: string): string {
  const cc = country.toUpperCase()
  const pattern = POSTCODE_PATTERNS[cc]
  if (!pattern) return ''
  let compact = alnum(q)
  for (const prefix of pattern.prefixes) {
    const rest = compact.startsWith(prefix) ? compact.slice(prefix.length) : ''
    if (rest && pattern.partial.test(rest) && !pattern.partial.test(compact)) {
      compact = rest
      break
    }
  }
  if (!compact || !pattern.partial.test(compact)) return ''
  if (!pattern.coarse || !pattern.parts) return compact
  const full = canonicalPostcode(cc, compact)
  if (full) return postcodeArea(cc, full)
  // Written in two parts: the first is the area.
  const words = q.trim().toLowerCase().split(/[\s-]+/).filter(Boolean)
  if (words.length > 1 && pattern.parts[0].test(alnum(words[0]!))) return alnum(words[0]!)
  // An area code so far (`SW12`, `K1A`): a prefix of every area that starts so.
  if (pattern.parts[0].test(compact)) return compact
  // Run together (`SW1A2`, `1012A`): the longest head that is a whole area code.
  for (let i = compact.length - 1; i > 0; i--) {
    if (pattern.parts[0].test(compact.slice(0, i))) return compact.slice(0, i)
  }
  return compact
}

/** A page of the addresses on one unit postcode, as geocoding results. */
export interface PostcodeAddresses {
  /** Addresses on the postcode in the data, across every page. */
  total: number
  offset: number
  limit: number
  results: GeocodingResult[]
}

/**
 * The addresses on a unit postcode `record` (#156, `include=addresses`), a
 * page at a time, in street and house-number order. Each is a result like
 * suggest's, with an address id `GET /v1/retrieve/{id}` answers. Null when
 * the country's data keeps no address lists; `unavailable` when the store
 * cannot answer.
 */
export async function findPostcodeAddresses(record: PostcodeRecord, deps: PostcodeDeps & { language?: string }, page: { limit: number, offset: number }): Promise<PostcodeAddresses | null> {
  if (record.level !== 'unit') return null
  if (!deps.store?.lookupPostcodeAddresses)
    throw new ApiError('unavailable', 'Postcode address lists are served from the address store, which is not available', { retryAfter: 5 })
  const code = record.postcode.replace(/\s+/g, '').toUpperCase()
  const lookup = await deps.store.lookupPostcodeAddresses(code, record.country, page)
  if (lookup.status !== 'ok')
    throw new ApiError('unavailable', 'The address store did not answer', { retryAfter: 1 })
  if (!lookup.supported) return null
  const ids = [...new Set(lookup.addresses.map(a => a.streetId))]
  const streets = new Map((ids.length ? await deps.index.get(ids) : []).map(d => [d.id, d]))
  const candidates: ResultCandidate[] = []
  for (const a of lookup.addresses) {
    const doc = streets.get(a.streetId)
    // The index and the store are on different releases: leave the address out rather than mislabel it.
    if (doc?.kind !== 'street') continue
    candidates.push({
      document: doc,
      id: encodeFeatureId({ kind: 'address', id: doc.id, number: a.houseNumber, ...(a.unit ? { unit: a.unit } : {}) }),
      source: a.source || (doc.source ?? 'mapshq'),
      relevance: 1,
      houseNumber: a.houseNumber,
      ...(a.unit ? { unit: a.unit } : {}),
      location: { lat: toDegrees(a.latE6), lng: toDegrees(a.lngE6) },
      postcode: record.postcode,
      confidence: a.placement === 'parcel' ? 'interpolated' : 'rooftop',
      accuracy: a.placement,
    })
  }
  const body = formatResults(candidates, '', { bbox: false, ...(deps.language ? { language: deps.language } : {}) })
  return { total: lookup.total, offset: page.offset, limit: page.limit, results: body.results }
}
