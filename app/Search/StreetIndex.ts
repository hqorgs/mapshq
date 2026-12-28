/**
 * The Tier 1 search contract (ADR 0004, #14).
 *
 * Tier 1 holds one document per street-in-locality, plus places, postcode
 * areas and points of interest (#145). Every engine (Typesense first, Meilisearch as fallback, the degraded
 * on-disk index from ADR 0002, and the in-memory index for tests) implements
 * this interface and passes `tests/search/street-index.contract.ts`.
 */

import { placeNameForms } from './CountryProfile'
import { profileFor } from './profiles'

/** Searchable fields, in the default weight order. */
export const STREET_FIELDS = ['name', 'name_alt', 'locality', 'postcodes', 'region'] as const
export type StreetField = typeof STREET_FIELDS[number]

/** Default per-field weights (ADR: query_by_weights 8,6,4,4,2). */
export const DEFAULT_FIELD_WEIGHTS: Record<StreetField, number> = { name: 8, name_alt: 6, locality: 4, postcodes: 4, region: 2 }

export const STREET_KINDS = ['street', 'place', 'district', 'region', 'country', 'postcode', 'poi'] as const
export type StreetKind = typeof STREET_KINDS[number]

export interface LatLng { lat: number, lng: number }

/** A Tier 1 document. Searchable text is already folded by the shared normalizer (#31). */
export interface StreetDocument {
  /** Stable uint64 street key as a decimal string; the same id keys Tier 2. */
  id: string
  kind: StreetKind
  name: string
  name_alt?: string[]
  locality: string[]
  region?: string[]
  postcodes?: string[]
  /** ISO 3166-1 alpha-2, upper case. */
  country: string
  location: LatLng
  /** Higher is more important; the final tie-break. */
  importance: number
  /** Stored, not indexed: display strings for the formatter. */
  display?: {
    /** A point of interest's name as the source wrote it (#145). */
    name?: string
    /** The house number of a point of interest's address (#145); a street document's numbers are in Tier 2. */
    number?: string
    street?: string
    locality?: string
    region?: string
    /** The district of a place that shares its name and region with another (#377). */
    district?: string
    postcode?: string
    /** A postcode area's localities, most addresses first (#156). */
    localities?: string[]
    /** Per-language display names for bilingual regions (#149), keyed by ISO 639-1 code. */
    names?: Record<string, { street?: string, locality?: string }>
  }
  bbox?: [number, number, number, number]
  /** Number of address points on the street (Tier 2), 0 for places. */
  addresses?: number
  /** Slug of the primary data source behind the document (ADR 0003), for `properties.source` when no house number was resolved. */
  source?: string
  /** A point of interest's category (#145): Overture's `basic_category`, such as `restaurant` or `train_station`. */
  category?: string
  /** A point of interest's public categories (#151, `resources/search/categories.json`), such as `coffee`: what `categories=` and category search filter on. */
  categories?: string[]
}

/** The spellings of the towns shown last: an import asks for the same few many times over. */
const shownForms = new Map<string, readonly string[]>()
const MAX_SHOWN_FORMS = 10_000

function formsOfShown(town: string, country: string): readonly string[] {
  const key = `${country} ${town}`
  let forms = shownForms.get(key)
  if (!forms) {
    if (shownForms.size >= MAX_SHOWN_FORMS)
      shownForms.clear()
    shownForms.set(key, forms = placeNameForms(town, profileFor(country)))
  }
  return forms
}

/**
 * The towns a street is in itself: the one it is shown in, in each spelling
 * (`n york` and `north york`), and the city that is a district of
 * (`CountryProfile.cities`: Toronto, #324). What else it lists may be its
 * province, which has the name of a city. Every one where a district is no
 * part of an address: a street in the United States lists its post town and
 * its municipality, and people write either (#314).
 */
export function ownTowns({ locality, country, display }: Pick<StreetDocument, 'locality' | 'country'> & { display?: { locality?: string } }): readonly string[] {
  const profile = profileFor(country)
  if (!profile || locality.length < 2)
    return locality
  if (!profile.districtIsPlace)
    return locality
  const shown = display?.locality ? formsOfShown(display.locality, country) : []
  return locality.filter((town, i) => i === 0 || shown.includes(town) || profile.cities.has(town))
}

/** Whether the document is a street of `town` itself, not of a village that lists it as its province. */
export function isInTown(doc: Pick<StreetDocument, 'kind' | 'locality' | 'country' | 'display'>, town: string): boolean {
  return doc.kind === 'street' && ownTowns(doc).includes(town)
}

/** Letters a word needs for a typo in it to be corrected, and with `StreetHypothesis.shortTypos` (Typesense `min_len_1typo`). */
export const MIN_TYPO_LETTERS = 5
export const MIN_SHORT_TYPO_LETTERS = 4

/** One way of reading the user's query, produced by the hypothesis builder (#48). */
export interface StreetHypothesis {
  /** Folded query text for Tier 1 (house number and unit already removed). */
  text: string
  /** Fields to search; defaults to every field. */
  fields?: StreetField[]
  /** Whether the last token is matched as a prefix (true while typing). Default true. */
  prefix?: boolean
  /** Restrict to these countries (upper-case ISO codes). */
  countries?: string[]
  /** Restrict to these kinds. */
  kinds?: StreetKind[]
  /** Restrict to streets whose own town, the first of their localities, is exactly this one (#273). */
  town?: string
  /** Restrict POI hits to these public categories (#145, #151). */
  categories?: string[]
  /** Bias ranking toward this point (ties within a text-match bucket break by distance). */
  proximity?: LatLng
  /**
   * With `proximity`: only documents within this many metres of it. For kinds
   * whose location is indexed (places, postcodes, points of interest), such as
   * category search (#151).
   */
  radiusMeters?: number
  /** Restrict hits to this bounding box `[west, south, east, north]`. */
  bbox?: [number, number, number, number]
  /** Maximum hits for this hypothesis. Default 30. */
  limit?: number
  /**
   * When no document matches every token, try again without the last token,
   * then the last two, keeping at least one (Typesense `drop_tokens_threshold: 1`,
   * `drop_tokens_mode: right_to_left`), and never only one that every street
   * has (`leastKept`). A word that matches nothing, such as a
   * mistyped short locality (`pari`), then narrows nothing instead of emptying
   * the result. Tokens left after a drop are complete words, so none is matched
   * as a prefix. Default false.
   */
  dropTokens?: boolean
  /**
   * Whether a word may match with a typo. Not in a reading that respells a
   * name itself: `charle s st` for `charles st` is one letter from Charles
   * Street South. Default true.
   */
  typos?: boolean
  /**
   * Whether words of four letters may match with a typo too (`mian street`),
   * not only those of five and more. They have many neighbours, so only for a
   * search that found nothing with all its words (#326). Default false.
   */
  shortTypos?: boolean
}

export interface StreetHit {
  document: StreetDocument
  /** 0 to 1, comparable within one engine only. */
  textScore: number
  /** Present when the hypothesis had a proximity point. */
  distanceMeters?: number
  /** Number of query tokens matched with a typo. */
  typos: number
  /** Trailing query tokens dropped to find this hit (`dropTokens`); 0 or absent when every token matched. */
  droppedTokens?: number
  /** The town typed was matched, maybe in another spelling, though words were left out (`Vilnius` for `Vilniaus m.`, #345). */
  inTownTyped?: true
  /** The fields the query's tokens matched in, in `STREET_FIELDS` order (the playground's inspector, #124); always with `explain`. */
  matchedFields?: StreetField[]
}

/** One request to the engine, and the searches in it, in the engine's own words. */
export interface EngineRound {
  /** Its whole time, the wait for the engine included. */
  ms: number
  /** `kept`: answered from what the engine said before, without asking it. */
  searches: Array<{ q: string, fields: string, prefix: string, filter?: string, found: number, ms: number, kept?: true }>
}

export interface SearchOptions {
  signal?: AbortSignal
  /** Engine-side time budget; engines that support it stop early and return what they have. */
  cutoffMs?: number
  /**
   * Report `matchedFields` on every hit (the playground's inspector, #124).
   * Engines that match natively may skip working them out otherwise.
   */
  explain?: boolean
  /** Told of every request to the engine: what it was asked, and how long each search took it (`debug`, internal keys). */
  onEngineSearches?: (round: EngineRound) => void
  /**
   * Called when the engine ran out of time after it had found some of the
   * answer, which is then returned: right as far as it goes, and not to be
   * cached. An engine that has found nothing throws `IndexTimeoutError`.
   */
  onPartial?: () => void
}

export interface IndexHealth {
  /** The engine process answers. */
  ok: boolean
  /** A release is active and searchable. */
  ready: boolean
  /** The engine is reachable but still loading its index (e.g. Typesense HTTP 503 during startup). */
  loading?: boolean
  detail?: string
}

export interface IndexStats {
  activeRelease: string | null
  releases: string[]
  documents: number
  /** Resident memory used by the index, when the engine reports it. */
  memoryBytes?: number
}

export interface ImportResult { imported: number, failed: number, errors: string[] }

/**
 * Thrown by `search` when the engine cannot serve: no release is active, or
 * the engine cannot be reached (restarting, warming). ADR 0002's degraded
 * mode answers from the on-disk prefix index then.
 */
export class IndexUnavailableError extends Error {
  constructor(message = 'No index release is active') {
    super(message)
    this.name = 'IndexUnavailableError'
  }
}

/**
 * Thrown by `search` when the engine is up but did not answer in time: it is
 * overloaded, not gone. The request is shed (503 with a short Retry-After)
 * rather than sent to degraded mode: its time is already used up.
 */
export class IndexTimeoutError extends Error {
  constructor(message = 'The search engine did not answer in time') {
    super(message)
    this.name = 'IndexTimeoutError'
  }
}

/**
 * Thrown by `search` when the engine never started on it: every slot was taken
 * for as long as a search may wait (#262). Most of the request's time is left,
 * so an index on disk with `boundedReads` can still answer it.
 */
export class IndexBusyError extends IndexTimeoutError {
  constructor(message = 'The search engine had no slot free') {
    super(message)
    this.name = 'IndexBusyError'
  }
}

/** A geo query: documents nearest a point (reverse geocoding, #56). */
export interface NearestQuery {
  point: LatLng
  kinds?: StreetKind[]
  countries?: string[]
  /** Only points of interest with one of these public categories (#151). */
  categories?: string[]
  /** Only documents within this distance. */
  maxMeters?: number
  /** Default 5. */
  limit?: number
}

export interface StreetIndex {
  readonly engine: string
  /** One result list per hypothesis, in order. */
  search: (hypotheses: StreetHypothesis[], options?: SearchOptions) => Promise<StreetHit[][]>
  /** Documents of the active release by id, in the order asked; missing ids are left out (`/v1/retrieve`, #54). */
  get: (ids: readonly string[], options?: SearchOptions) => Promise<StreetDocument[]>
  /**
   * Whether `nearest` finds streets too. Typesense keeps no location for them
   * (#221), so there the address store answers which street is near (#275).
   */
  readonly streetsByDistance: boolean
  /**
   * No search reads in proportion to what it matches, so any of them answers
   * in time however common its words. Of the index on disk (ADR 0002): only a
   * file in the layout that allows it may take searches the engine is too busy
   * for (#262), as an older one can spend seconds on a single letter.
   */
  readonly boundedReads?: boolean
  /** Documents nearest `point`, closest first, each with `distanceMeters` (Typesense: geo sort on `location`). */
  nearest: (query: NearestQuery, options?: SearchOptions) => Promise<StreetHit[]>
  /** The `limit` most important places of each of these countries, for `BigTowns` (#285). Absent where listing them means reading the whole index. */
  largestTowns?: (countries: readonly string[], limit: number) => Promise<StreetDocument[]>
  health: () => Promise<IndexHealth>
  stats: () => Promise<IndexStats>
  /** Create an empty, inactive release. Fails if it exists. */
  createRelease: (release: string) => Promise<void>
  /** Stream documents into an inactive release. */
  import: (release: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>) => Promise<ImportResult>
  /** Make a release the one `search` reads. Atomic: a search sees the old or the new release, never a mix. */
  activate: (release: string) => Promise<void>
  /** Remove an inactive release. Dropping the active release fails. */
  drop: (release: string) => Promise<void>
  /**
   * A view that reads `release` whatever is activated later, sharing this
   * index's storage. The release swap (#41) hands each request one view, so a
   * request never searches one release and resolves against another.
   */
  pin: (release: string) => StreetIndex
}

/** Great-circle distance in metres. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * The shared ranking rule (ADR 0004 search parameters): text-match bucket
 * first, then distance when there is a proximity point, then importance.
 * Engines that rank natively must produce the same order; this is what the
 * contract suite checks against.
 */
export function compareHits(a: StreetHit, b: StreetHit, buckets = 6): number {
  const bucket = (s: number): number => Math.min(buckets - 1, Math.floor(s * buckets))
  return bucket(b.textScore) - bucket(a.textScore)
    || (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0)
    || b.document.importance - a.document.importance
    || a.document.id.localeCompare(b.document.id)
}
