/**
 * The suggest pipeline (#53): one typed query to ranked, formatted results.
 *
 *   tokenize (#47) → hypotheses (#48, at most two) → Tier 1 search (#46)
 *   → Tier 2 house-number probe (#49) → resolution (#50) → ranking (#51)
 *   → formatting (#52)
 *
 * Deadlines: the whole request has `deadlineMs`. Tier 1 gets what is left;
 * if it cannot answer in time the request is `unavailable` (503), because
 * there is nothing to show. Shortly before that, the index on disk is asked
 * beside a slow engine (`searchTier1`). Tier 2 only adds precision, so when it times
 * out or is down the results come back at street level instead.
 *
 * The function is engine-agnostic (any `StreetIndex`) and holds no state,
 * so `SuggestAction`, `/v1/search` and the tests all drive the same code.
 */

import type { GeoParams } from './params'
import type { Hypothesis } from './Query/hypotheses'
import type { RankCandidate, RankedCandidate, RankWeights, ScoreParts } from './rank'
import type { Resolution } from './resolveHouseNumber'
import type { BigTowns } from './BigTowns'
import type { EngineRound, LatLng, SearchOptions, StreetDocument, StreetField, StreetHit, StreetHypothesis, StreetIndex, StreetKind } from './StreetIndex'
import { unitAsWritten } from './CountryProfile'
import { haversineMeters, IndexBusyError, IndexTimeoutError, IndexUnavailableError, MIN_SHORT_TYPO_LETTERS, ownTowns, STREET_FIELDS, STREET_KINDS } from './StreetIndex'
import { editDistance, tokenMatch } from './MemoryStreetIndex'
import type { PostcodeAddressLookup, PostcodeLookup, RedirectLookup, ReverseCellLookup, StreetKeyLookup, StreetLookup, StreetRef } from './AddressStore'
import type { ResultCandidate } from './format'
import type { PostcodeRecord } from './postcodes'
import type { ResultEnvelope } from './types'
import { ApiError } from '../Support/ApiError'
import { hostReport } from '../Support/hostReport'
import { encodeFeatureId } from './FeatureId'
import { formatResults } from './format'
import { isAround, isAtPostcode, isBesideSmallTown } from './atPostcode'
import { resolveLocation } from './location'
import { floorAsWritten } from './Query/floors'
import type { OtherName } from './givenNames'
import type { OtherType } from './otherType'
import type { WithoutNeighbourhood } from './neighbourhood'
import type { SpareWord } from './spareWords'
import type { ShorterTown } from './longerTowns'
import { otherNameFits, otherNames } from './givenNames'
import { isInShorterTown, isOtherTownThere, shorterTowns, wholeTowns } from './longerTowns'
import { foldText } from './normalize'
import { profileFor } from './profiles'
import { linkWordsOf, tellingTownName } from './profiles/languages'
import { numberOnStreet } from './Query/classify'
import { asRead } from './Query/closingRegion'
import { buildHypotheses, withoutPostcode, withRegionCode } from './Query/hypotheses'
import { isOnlyHouse, isVillage, namedHouses, villageHouses, villagesTyped } from './Query/namedHouse'
import { NO_NUMBER } from './Query/numberParts'
import { detectCategoryQuery } from './Query/CategoryDetector'
import { POSTCODE_PATTERNS } from '../Data/PostcodePatterns'
import { areaPostcodeReadings, areasWithTown, besidePostcode, findAreas, findPostcode, postcodeAreaPrefix, postcodeCandidate, unitPostcodeReadings } from './postcodes'
import { parseLocationInput } from './Query/LocationInput'
import { tokenize, withoutVowelMarks } from './Query/tokenize'
import { countriesOfRegionCode, goesBy, hasTellingWord, isCalled, meansTown, MIN_REGION_PREFIX, NAMED_CITY_IMPORTANCE, nameInQuery, rank, regionsOfCode, sharesNameWord, tellingWords } from './rank'
import { resolveHouseNumber } from './resolveHouseNumber'
import { otherTypes, otherTypesInTown } from './otherType'
import { fitsNeighbourhood } from './neighbourhood'
import { spareWords } from './spareWords'
import { otherSpellings } from './shortWords'
import { toDegrees } from './tier2/codec'
import { matchUnit } from './tier2/UnitCodec'

export interface SuggestConfig {
  /** Queries shorter than this (after trimming) return no results, not an error. */
  minLength: number
  /** Budget for the whole request. */
  deadlineMs: number
  /** Tier 1 hits fetched per hypothesis, before ranking. */
  candidatesPerHypothesis: number
  /** Streets probed in Tier 2 per hypothesis that carries a house number. */
  probeStreets: number
  maxInterpolationGapMeters: number
  rank?: Partial<RankWeights>
  /**
   * The release serves points of interest (#145, `config.mapshq.poi.enabled`).
   * A request without `types` then leaves them out; the action names every
   * type when a team's default includes them (app/Search/poiAccess.ts).
   */
  poi?: boolean
  /** Category search (#151): how far from `proximity` its places may be (`config.mapshq.poi.maxCategoryRadiusMeters`). */
  categoryRadiusMeters?: number
}

export const DEFAULT_SUGGEST_CONFIG: SuggestConfig = {
  minLength: 2,
  deadlineMs: 50,
  candidatesPerHypothesis: 20,
  probeStreets: 10,
  maxInterpolationGapMeters: 300,
}

export interface SuggestDeps {
  index: StreetIndex
  /** On-disk degraded prefix index (ADR 0002, #9), queried when Tier 1 is unavailable or warming up. */
  degradedIndex?: StreetIndex | null
  /** The Tier 2 store; absent or unavailable means street-level results. */
  store?: {
    lookupStreets: (ids: ReadonlyArray<StreetRef>) => Promise<StreetLookup>
    /** What an id the release no longer serves became (#58); `/v1/retrieve` only. */
    redirect?: (id: string) => Promise<RedirectLookup>
    /** A full unit postcode (#30, #156). */
    lookupPostcode?: (code: string, country: string) => Promise<PostcodeLookup>
    /** A page of the addresses on a full unit postcode (#156, `include=addresses`). */
    lookupPostcodeAddresses?: (code: string, country: string, page: { limit: number, offset: number }) => Promise<PostcodeAddressLookup>
    /** The streets a verification key names (#141, `POST /v1/verify`). */
    lookupStreetKey?: (country: string, postcode: string, name: string) => Promise<StreetKeyLookup>
    /** Nearest address points from Tier 2 zoom-16 quadkey cells (#140, `GET /v1/reverse`). */
    lookupReverseCells?: (point: LatLng, options: { radiusMeters: number, limit: number, country?: string }) => Promise<ReverseCellLookup>
  } | null
  /** The release's largest towns, for one that is still being typed (#285). */
  towns?: BigTowns
  /** Active release id, reported in `X-MapsHQ-Release` even when Tier 2 is not probed. */
  release?: string
  /** Credit lines for the sources behind the results (#44). */
  attribution: (sources: readonly string[]) => string
  /** Clock, for tests. */
  now?: () => number
}

export interface SuggestRequest {
  q: string
  params: GeoParams
  /** Attach ranking score parts (secret keys only; the action decides). */
  debug?: boolean
  /** Also answer what the engine was asked and how long it took (`debug_searches`), and what the host is short of (`debug_host`): for MapsHQ's own keys. */
  engine?: boolean
  /**
   * The query is finished, not being typed (`/v1/search`): its last word is
   * matched whole, never as a prefix.
   */
  complete?: boolean
}

export type SuggestStage = 'parse' | 'tier1' | 'tier2' | 'rank' | 'format'

export interface SuggestOutcome {
  body: ResultEnvelope
  /** Milliseconds per stage, for `Server-Timing`. */
  timings: Partial<Record<SuggestStage, number>>
  /** True when Tier 2 could not answer and house numbers were not resolved, or Tier 1 answered in part. Never cached. */
  degraded: boolean
  /** Tier 2 release that answered, when it did. */
  release?: string
}

/** Every kind but points of interest: what a request without `types` searches while they are opt-in (#145). */
const KINDS_WITHOUT_POI: StreetKind[] = STREET_KINDS.filter(kind => kind !== 'poi')

/**
 * `types` to Tier 1 kinds: addresses and streets are both street documents.
 * Without `types`, every kind, except points of interest when the release
 * has them: those are asked for by name.
 */
export function kindsFor(types: GeoParams['types'], config: Pick<SuggestConfig, 'poi'> = {}): StreetKind[] | undefined {
  if (!types)
    return config.poi ? KINDS_WITHOUT_POI : undefined
  const kinds = new Set<StreetKind>()
  for (const t of types) kinds.add(t === 'address' ? 'street' : t)
  return [...kinds]
}

/** The engine is up but did not answer in time, or the request's deadline passed: a busy search (503), not an outage. */
function isSlow(error: unknown, signal?: AbortSignal): boolean {
  const name = (error as Error)?.name
  return error instanceof IndexTimeoutError || Boolean(signal?.aborted) || name === 'AbortError' || name === 'TimeoutError'
}

function searchKey(h: StreetHypothesis): string {
  return [
    h.text,
    h.fields?.join(',') ?? '',
    h.prefix === false ? '0' : '1',
    h.countries?.join(',') ?? '',
    h.kinds?.join(',') ?? '',
    h.town ?? '',
    h.categories?.join(',') ?? '',
    h.proximity ? `${h.proximity.lat},${h.proximity.lng}` : '',
    h.radiusMeters ?? '',
    h.bbox?.join(',') ?? '',
    h.limit ?? '',
    h.dropTokens ? '1' : '0',
    h.typos === false ? '0' : '1',
    h.shortTypos ? '1' : '0',
  ].join('\u0000')
}

/**
 * What is left of a request's time when an answer of the index on disk is
 * taken for a slow engine's; half of it where less is left. Of 225,417 test
 * searches on a full release the disk took 1 ms at the median and 483 at most.
 */
const DISK_RESERVE_MS = 500
/**
 * The disk is asked before that, at this part of the engine's time: with every
 * CPU busy a costly search and those before it took longer than what was left (#41).
 */
const DISK_ASKED_AT = 0.6

/** Searches the index on disk has at once for a slow engine: it reads one after another, and all of them come in the same moment. */
const MAX_BESIDE_SLOW = 16
const besideSlowNow = new WeakMap<StreetIndex, number>()

/**
 * The first of a slow engine and the index on disk to answer. The disk knows
 * fewer misspellings, so where it finds nothing the engine is waited for until
 * its time is up, and where it fails the engine can still answer. What the
 * disk finds is kept for `engineFirstMs`, unless the engine fails sooner.
 */
async function besideSlow<T extends { hitLists: StreetHit[][] }>(engine: Promise<T>, index: StreetIndex, fromDisk: (index: StreetIndex) => Promise<T>, engineFirstMs: number): Promise<T> {
  const running = besideSlowNow.get(index) ?? 0
  if (running >= MAX_BESIDE_SLOW) return engine
  besideSlowNow.set(index, running + 1)
  const disk = fromDisk(index).finally(() => besideSlowNow.set(index, besideSlowNow.get(index)! - 1))
  const engineHadItsTime = within(engine.catch(() => {}), engineFirstMs)
  const found = disk.then(async (answer) => {
    if (!answer.hitLists.some(hits => hits.length)) throw new Error('nothing on disk')
    await engineHadItsTime
    return answer
  })
  return Promise.any([engine, found]).catch(() => disk.catch((failure: unknown) => engine.catch((error: unknown) => {
    // Both were late: the log should say so of both.
    throw error instanceof IndexTimeoutError || (error as Error)?.name === 'TimeoutError'
      ? new IndexTimeoutError(`${(error as Error).message}; on disk: ${(failure as Error)?.message ?? failure}`)
      : error
  })))
}

/** What `work` gives within `ms`, else undefined. It goes on meanwhile. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), ms) })])
  }
  finally {
    clearTimeout(timer)
  }
}

async function searchTier1(
  deps: SuggestDeps,
  searches: StreetHypothesis[],
  options: Pick<SearchOptions, 'explain' | 'onEngineSearches'> & { signal: AbortSignal, cutoffMs: number },
): Promise<{ hitLists: StreetHit[][], degraded: boolean }> {
  let unique = searches
  let remap: number[] | undefined
  if (searches.length > 1) {
    const deduped: StreetHypothesis[] = []
    const byKey = new Map<string, number>()
    const indices: number[] = []
    for (const s of searches) {
      const key = searchKey(s)
      const at = byKey.get(key)
      if (at !== undefined) {
        indices.push(at)
      }
      else {
        byKey.set(key, deduped.length)
        indices.push(deduped.length)
        deduped.push(s)
      }
    }
    if (deduped.length < searches.length) {
      unique = deduped
      remap = indices
    }
  }
  const expand = (lists: StreetHit[][]): StreetHit[][] => remap ? remap.map(i => lists[i]!) : lists
  type Answer = { hitLists: StreetHit[][], degraded: boolean }
  const fromDisk = async (index: StreetIndex): Promise<Answer> => ({ hitLists: expand(await index.search(unique, options.explain ? { explain: true } : {})), degraded: true })
  try {
    let partial = false
    const engine = deps.index.search(unique, { ...options, onPartial: () => { partial = true } }).then((lists): Answer => ({ hitLists: expand(lists), degraded: partial }))
    if (deps.degradedIndex?.boundedReads !== true) return await engine
    const engineMs = Math.max(options.cutoffMs - DISK_RESERVE_MS, options.cutoffMs / 2)
    const answer = await within(engine, engineMs * DISK_ASKED_AT)
    if (answer) return answer
    // The engine is slow, as while a release is imported (#41). Its own search goes on until its time is up, so that a
    // costly answer is kept for the next one who asks.
    return await besideSlow(engine, deps.degradedIndex, fromDisk, engineMs * (1 - DISK_ASKED_AT))
  }
  catch (error) {
    // The on-disk index (ADR 0002) answers for an engine that is down, and for
    // one that had no slot free, when its file answers any search in bounded
    // time (#262). One the engine was slow at it was asked above, while there was time.
    const { degradedIndex } = deps
    const askDisk = error instanceof IndexUnavailableError || (error instanceof IndexBusyError && degradedIndex?.boundedReads === true)
    let cause = error
    if (degradedIndex && askDisk && !options.signal.aborted) {
      try {
        return await fromDisk(degradedIndex)
      }
      catch (failure) {
        // An engine that is down is reported by what the index on disk said, a busy one as busy, with what the disk said.
        cause = error instanceof IndexUnavailableError ? failure : new IndexBusyError(`${(error as Error).message}; on disk: ${(failure as Error)?.message ?? failure}`)
      }
    }
    if (isSlow(cause, options.signal))
      throw new ApiError('unavailable', 'Search did not answer in time', { retryAfter: 1, cause })
    throw cause
  }
}

function inBbox(hit: Pick<StreetHit, 'document'>, bbox: NonNullable<GeoParams['bbox']>): boolean {
  const [w, s, e, n] = bbox
  const { lat, lng } = hit.document.location
  if (lat < s || lat > n)
    return false
  return w <= e ? lng >= w && lng <= e : lng >= w || lng <= e
}

/** Whether a search found nothing, or only what is left when half its words or more are dropped. */
function missed(hits: readonly StreetHit[], text: string): boolean {
  const words = text.split(' ').length
  return hits.every(hit => (hit.droppedTokens ?? 0) * 2 >= words)
}

/** A hit of a reading without its postcode, as one that had to leave that word out, unless its street has it. */
function missingPostcode(hit: StreetHit, reading: Hypothesis): StreetHit {
  if (hit.document.postcodes?.includes(reading.postcodeWord!))
    return hit
  const words = reading.search.text.split(' ').length
  return { ...hit, droppedTokens: (hit.droppedTokens ?? 0) + 1, textScore: hit.textScore * words / (words + 1) }
}

/** Digits of a postcode that tell the region: the first two of a German or Spanish one, and of most others. */
const POSTCODE_REGION = 2

/** Of streets found without the postcode typed, those of its region when there are any: Burgdorf is a town near Hannover and one near Braunschweig (#345). */
function nearPostcode(hits: readonly StreetHit[], postcode: string): StreetHit[] {
  const region = postcode.slice(0, POSTCODE_REGION)
  const near = (hit: StreetHit): boolean => !!hit.document.postcodes?.some(code => code.startsWith(region))
  return hits.some(near) ? hits.filter(hit => near(hit) || !hit.document.postcodes?.length) : [...hits]
}

/** A hit of a reading without what comes before the street, as one that had to leave those words out (#341). */
function missingName(hit: StreetHit, reading: Hypothesis): StreetHit {
  const words = reading.search.text.split(' ').length
  return { ...hit, droppedTokens: (hit.droppedTokens ?? 0) + reading.nameWords!, textScore: hit.textScore * words / (words + reading.nameWords!) }
}

/**
 * The hits of a search that asks for the query's words in another form, or
 * without some: one that has every word asked for is as good as a match of
 * the query. The engine scores by the number of words, so it would put a
 * street that has four of five words typed before one that has all of three
 * (`av. de los insurgentes sur`, #325).
 */
function asTyped(hits: readonly StreetHit[]): StreetHit[] {
  const best = Math.max(0, ...hits.filter(hit => !hit.droppedTokens).map(hit => hit.textScore))
  return hits.map(hit => hit.droppedTokens || !best ? hit : { ...hit, textScore: hit.textScore / best, inTownTyped: true })
}

/** A hit of a search without `count` first names of the street, as one that had to leave them out (#346). */
function lackingWords(hit: StreetHit, { text }: StreetHypothesis, count: number): StreetHit {
  const words = text.split(' ').length
  return count ? { ...hit, droppedTokens: (hit.droppedTokens ?? 0) + count, textScore: hit.textScore * (words - count) / words } : hit
}

/** The words of a reading that may name its street and town: all but its postcode. */
function addressWords(reading: Hypothesis, search: StreetHypothesis): string[] {
  return search.text.split(' ').filter(word => word !== reading.postcodeWord)
}

/** Whether a hit has every word typed, or all but the postcode: a wrong one is no reason to look for another street. */
function hasAllWords({ document, droppedTokens }: StreetHit, reading: Hypothesis, search: StreetHypothesis): boolean {
  return !droppedTokens || (!!reading.postcodeWord && tokenMatch(document, addressWords(reading, search), search.fields ?? STREET_FIELDS, search.prefix !== false) !== null)
}

/**
 * The hits, those that lack no more than the postcode as ones that left out
 * only that word: the engine drops words from the end, so the town after the
 * postcode counts as dropped too, also where the street has it (#345).
 */
function lackingPostcode(hits: readonly StreetHit[], reading: Hypothesis, search: StreetHypothesis): StreetHit[] {
  const { postcodeWord } = reading
  if (!postcodeWord || hits.some(hit => !hit.droppedTokens))
    return [...hits]
  const words = search.text.split(' ').length
  const lacking = new Set(hits.filter(hit => hit.document.kind === 'street' && hasAllWords(hit, reading, search)))
  const near = new Set(nearPostcode([...lacking], postcodeWord))
  return hits.filter(hit => !lacking.has(hit) || near.has(hit))
    .map(hit => near.has(hit) ? { ...hit, droppedTokens: 1, inTownTyped: true as const, textScore: Math.max(hit.textScore, (words - 1) / words) } : hit)
}

/** Whether the words of a reading are the query's own, so that its neighbourhood is asked for once. */
function asksForRest({ reason }: Hypothesis): boolean {
  return reason === 'primary' || reason === 'other-profile' || reason === 'without-name' || reason === 'street-type-typo'
}

/** A search asked once more in other words, for the reading `i`, and what those words leave out or change. */
interface AskedAgain { i: number, search: StreetHypothesis, shorter?: ShorterTown, noPostcode?: true, named?: OtherName, spare?: SpareWord, there?: OtherType, around?: WithoutNeighbourhood, spelled?: SpelledAtPostcode }

/** A query with its street in another spelling, up to the postcode in `text`, and the words after it. */
interface SpelledAtPostcode { text: string, whole: string, after: number }

/**
 * The street in its other spellings at the postcode alone: `u. Zulgstrasse 1,
 * 3613 Heimberg` is Untere Zulgstrasse in Steffisburg, which shares that
 * postcode (#443). None where nothing follows the postcode.
 */
function spelledAtPostcode({ country, postcodeWord }: Hypothesis, { text, prefix }: StreetHypothesis): SpelledAtPostcode[] {
  const after = postcodeWord ? text.split(' ').length - 1 - text.split(' ').indexOf(postcodeWord) : 0
  if (!postcodeWord || !after || text.startsWith(`${postcodeWord} `))
    return []
  return otherSpellings(text, country, prefix !== false).map(whole => ({ whole, after, text: whole.split(' ').slice(0, -after).join(' ') }))
}

/**
 * The other spellings of a street that was found, but only at other postcodes
 * than the one typed: `rua 1 de maio 7150-321` is Rua 1º de Maio there, and
 * Lisbon has a Rua 1 de Maio (#411). With the reading each belongs to.
 */
function atPostcodeSpelled(readings: readonly Hypothesis[], searches: readonly StreetHypothesis[], hitLists: readonly StreetHit[][]): Array<{ i: number, text: string }> {
  if (hitLists.some(list => list.some(hit => !hit.droppedTokens)))
    return []
  const asked = new Set(searches.map(({ text }) => text))
  return searches.flatMap(({ text, prefix }, i) => readings[i]!.postcodeWord ? otherSpellings(text, readings[i]!.country, prefix !== false).map(other => ({ i, text: other })) : [])
    .filter(({ text }) => !asked.has(text) && !!asked.add(text))
}

/**
 * The hits, with those that lack a word typed below the best street at the
 * postcode typed. Another reading's hits are scored on their own, and each
 * engine scores in its own way: `rua 1 de maio 7150-321` is the street there,
 * not Lisbon's, which is also a Rua Primeiro de Maio (#411).
 */
function belowPostcode(hitLists: StreetHit[][], readings: readonly Hypothesis[], searches: readonly StreetHypothesis[]): StreetHit[][] {
  let best = 0
  hitLists.forEach((list, i) => {
    const { postcodeWord } = readings[i]!
    for (const hit of postcodeWord ? list : []) {
      if (!hit.droppedTokens && hit.document.kind === 'street' && hit.document.postcodes?.includes(postcodeWord!))
        best = Math.max(best, hit.textScore)
    }
  })
  if (!best)
    return hitLists
  return hitLists.map((list, i) => {
    const words = searches[i]!.text.split(' ').length
    const most = best * (words - 1) / words
    return list.map(hit => hit.droppedTokens && hit.textScore > most ? { ...hit, textScore: most } : hit)
  })
}

/** The hits without a document's second one. */
function distinctHits(hits: readonly StreetHit[]): StreetHit[] {
  const ids = new Set<string>()
  return hits.filter(({ document }) => !ids.has(document.id) && !!ids.add(document.id))
}

/**
 * The text of a search without the small words of the country's languages, for
 * a street typed with one it does not have. The first word and the one being
 * typed stay. Undefined when it has none, or nothing would be left to go by.
 */
function withoutLinkWords(search: StreetHypothesis, country: string): string | undefined {
  const links = linkWordsOf(profileFor(country)?.languages ?? [])
  const words = search.text.split(' ')
  const left = words.filter((word, i) => i === 0 || (search.prefix !== false && i === words.length - 1) || !links.has(word))
  return left.length > 1 && left.length < words.length ? left.join(' ') : undefined
}

/** Whether a word typed out has as few letters as only `StreetHypothesis.shortTypos` corrects. */
function hasShortWord({ text, prefix, typos }: StreetHypothesis): boolean {
  const words = text.split(' ')
  return typos !== false && words.some((word, i) => word.length === MIN_SHORT_TYPO_LETTERS && !/\d/.test(word) && (prefix === false || i < words.length - 1))
}

/** Shortest last word that is looked for as a town: `b` would offer every town that starts with it. */
const MIN_TOWN_WORD = 3

/**
 * Whether a hit that had to leave words out still has the last of `words`,
 * which names the town, in its name, town or region, and a word of the
 * street's name. `marienplatz 1 münchen` finds houses in other cities (#269);
 * `10 main st springfield 99999` one in Springfield, for only the postcode
 * went. So does `6 aia tnav tallinn` in Tallinn: the typo stops the engine
 * before it gets to the town, and the street is there all the same.
 */
function isWhereTyped({ document, droppedTokens, inTownTyped }: StreetHit, words: readonly string[], prefix: boolean): boolean {
  if (!droppedTokens || inTownTyped)
    return true
  const last = words[words.length - 1]!
  const typed = (word: string): boolean => word === last || (prefix && last.length >= MIN_TOWN_WORD && word.startsWith(last))
  const { name, name_alt, locality, region, kind, country } = document
  const names = [name, ...(name_alt ?? [])]
  const towns = [...(kind === 'place' ? names : []), ...locality].filter(town => !isOtherTownThere(town, words, country))
  return [...(kind === 'place' ? [] : names), ...towns, ...(region ?? [])].some(text => text.split(' ').some(typed))
    && sharesNameWord(words.slice(0, -1), document)
}

/** The state a query ends in, by its code (`2360 old bethlehem pike quakertown pa`), and the words before it. */
function stateTyped(words: readonly string[], country: string): { code: string, words: string[] } | undefined {
  const code = words.at(-1)
  return code && words.length > 2 && profileFor(country)?.regionCodes.has(code) ? { code, words: words.slice(0, -1) } : undefined
}

/** Whether a record is in the state with this code: streets have the code, and places the name. */
function isInState({ region, country }: StreetDocument, code: string): boolean {
  const names = regionsOfCode(code, country)
  return !!region?.some(own => own === code || names.includes(own))
}

/** How far from the town typed its post office may deliver: a street is registered in the township around it. */
const POST_TOWN_METERS = 15_000

/** Whether a hit is in one of these towns, by any of its names: `vilnus` is how Lithuania's sources have Vilnius too. */
function isInOneOf({ document }: StreetHit, towns: readonly StreetHit[], words: readonly string[]): boolean {
  const names = new Set(towns.flatMap(town => [town.document.name, ...(town.document.name_alt ?? [])]))
  return document.kind === 'street' && document.locality.some(town => names.has(town)) && sharesNameWord(words, document)
}

/**
 * The town a query ends in, when no street or address of it was found (#264).
 * The engine drops words from the end when nothing has them all, so the town
 * goes first and the street the index does not have stays. Some countries have
 * towns only until the licences of their streets are cleared (ADR 0003), and
 * `andrassy ut 60 budapest` should still answer Budapest there. With `exact`,
 * only a town by exactly that name: the words before it did find something.
 */
async function townOf(reading: Hypothesis, search: StreetHypothesis, deps: SuggestDeps, remaining: number, exact: boolean): Promise<{ towns: StreetHit[], degraded: boolean }> {
  const typedWords = addressWords(reading, search)
  // Of the towns called that, the one in the state typed (`quakertown pa`).
  const state = stateTyped(typedWords, reading.country)
  const words = state?.words ?? typedWords
  // `münchen` alone was looked for already; `80331 münchen` was not without its postcode (#288).
  const least = reading.postcode ? 0 : 1
  if (words.length <= least || words[words.length - 1]!.length < MIN_TOWN_WORD || !/^[a-z]/.test(words[words.length - 1]!))
    return { towns: [], degraded: false }
  const typedTowns = [...wholeTowns(words, reading.country), ...[2, 1].filter(n => n <= words.length - least).map(n => words.slice(-n).join(' '))]
  const typing = search.prefix !== false
  // A town has one form of a shortened word in the index: `ste genevieve` is Sainte Genevieve, `sault ste marie` Sault Sainte Marie (#411).
  const three = words.length - least >= 3 ? words.slice(-3).join(' ') : ''
  const threeAlt = three && !/^\d/.test(three) ? otherSpellings(three, reading.country, typing) : []
  const tails = [...new Set([
    ...(threeAlt.length ? [three, ...threeAlt] : []),
    ...typedTowns.flatMap(tail => /^\d/.test(tail) ? [] : [tail, ...(tail.includes(' ') ? otherSpellings(tail, reading.country, typing) : [])]),
  ])]
  if (!tails.length)
    return { towns: [], degraded: false }
  const { proximity, countries, bbox, prefix, limit } = search
  const { hitLists, degraded } = await searchTier1(deps, tails.map(text => ({
    text,
    kinds: ['place' as const],
    dropTokens: false,
    typos: false,
    ...(state ? { prefix: false } : prefix !== undefined ? { prefix } : {}),
    ...(limit ? { limit } : {}),
    ...(countries ? { countries } : {}),
    ...(proximity ? { proximity } : {}),
    ...(bbox ? { bbox } : {}),
  })), { signal: AbortSignal.timeout(remaining), cutoffMs: remaining })
  if (exact || state)
    hitLists.forEach((list, i) => { hitLists[i] = list.filter(({ document }) => (document.name === tails[i] || !!document.name_alt?.includes(tails[i]!)) && (!state || isInState(document, state.code))) })
  // `weiden in der oberpfalz` ends in words that Neumarkt in der Oberpfalz has as well.
  hitLists.forEach((list, i) => { hitLists[i] = list.filter(({ document: { name, name_alt, country } }) => ![name, ...(name_alt ?? [])].some(town => isOtherTownThere(town, words, country))) })
  const at = hitLists.findIndex(list => list.length > 0)
  const missing = Math.max(0, words.length + (reading.postcode ? 1 : 0) - (at < 0 ? 0 : tails[at]!.split(' ').length))
  return { towns: (hitLists[at] ?? []).map(hit => ({ ...hit, droppedTokens: missing })), degraded }
}

/**
 * Whether a street's name has the town's words typed after it as well, so that
 * they need not be a town. Not when it has a word once that was typed for both:
 * `wiener straße wiener neustadt` is no Wiener Neustädter Straße, and
 * `via roma roma` is the one in Rome. A name typed twice is no street and town.
 */
function hasTownWords(name: string, street: readonly string[], tail: string, whole: boolean): boolean {
  if (!` ${name}${whole ? ' ' : ''}`.includes(` ${tail}${whole ? ' ' : ''}`))
    return false
  const town = tail.split(' ')
  if (street.join(' ') === tail)
    return true
  const own = name.split(' ')
  return town.every((word, i) => {
    const times = (words: readonly string[]): number => words.filter(other => other === word || (!whole && i === town.length - 1 && other.startsWith(word))).length
    return !times(street) || times(own) >= times(street) + times(town)
  })
}

/** Least letters of a town being typed to look for it: `mil` for Milano. */
const MIN_TOWN_PREFIX = 3

/** A typed unit the register does not have, as the street's country writes one. */
function typedUnit(h: Hypothesis, country: string): string {
  const typed = h.unitText ?? h.unit!.value.trim()
  const profile = profileFor(country)
  return h.floor ? floorAsWritten(typed) : profile ? unitAsWritten(typed, profile) : typed
}

/**
 * The town a query ends in, when streets were found only outside it: every
 * commune of the province lists "milano" too, and the index offers its most
 * important streets, so `via verdi 5 milano` did not find the one in Milan
 * (#273). With the words before it, which name the street. Undefined when a
 * street of the town itself is among them, or when the word is in a street's
 * name: `via roma` is asked in every town. A street that has no word of the
 * name typed does not count for either: all of Tallinn is found for `harju
 * tänav tallinn`, because it lies in Harju maakond, and for `horní praha` a
 * street called Praha, because it lies in a quarter called Horní something (#479).
 */
function townMissed(reading: Hypothesis, search: StreetHypothesis, hits: readonly StreetHit[]): InTown | undefined {
  const words = addressWords(reading, search)
  const streets = hits.filter(hit => hit.document.kind === 'street' && !hit.droppedTokens)
  for (const n of [3, 2, 1]) {
    if (n >= words.length)
      continue
    const tail = words.slice(-n).join(' ')
    // `roma` is Rome where a street lists it, and the beginning of Romano di Lombardia only where none does.
    const isWhole = streets.some(hit => hit.document.locality.includes(tail))
    const typed = (town: string | undefined): boolean => town === tail
      || (!isWhole && search.prefix !== false && tail.length >= MIN_TOWN_PREFIX && !!town?.startsWith(tail))
    const street = words.slice(0, -n)
    const inName = (name: string): boolean => hasTownWords(name, street, tail, search.prefix === false)
    // Found with a letter wrong, or by words that name no street of their own (`5 avenue`): nothing to go by. Unless
    // others have the name as typed: `vilniaus g vilnius` is Gedimino g. in Vilnius too, a letter wrong.
    const asTyped = streets.some(hit => sharesNameWord(street, hit.document))
    const named = (hit: StreetHit): boolean => (hit.typos > 0 && !asTyped) || sharesNameWord(street, hit.document) || !hasTellingWord(street, hit.document.country)
    if (streets.some(hit => named(hit) && (ownTowns(hit.document).some(typed) || [hit.document.name, ...(hit.document.name_alt ?? [])].some(inName))))
      return undefined
    for (const hit of streets) {
      const town = hit.document.locality.find(typed)
      if (town)
        return { town, street: street.join(' ') }
    }
  }
  return undefined
}

/**
 * The town a query ends in that has a word of its street's name as well, when
 * the streets found have that word but once: `tiergartenstraße tiergarten`, or
 * half typed. A small town is not among the largest (`townBeingTyped`), and a
 * street in it is not among the many called that.
 */
function townTypedTwice(reading: Hypothesis, search: StreetHypothesis, hits: readonly StreetHit[]): InTown | undefined {
  const words = addressWords(reading, search)
  const streets = hits.filter(hit => hit.document.kind === 'street' && !hit.droppedTokens)
  const whole = search.prefix === false
  for (const n of [3, 2, 1]) {
    const street = words.slice(0, -n)
    const tail = words.slice(-n).join(' ')
    if (street.length < 2 || tail.length < MIN_TOWN_PREFIX || /^\d/.test(tail))
      continue
    const names = streets.flatMap(({ document }) => [document.name, ...(document.name_alt ?? [])]).filter(name => ` ${name}${whole ? ' ' : ''}`.includes(` ${tail}${whole ? ' ' : ''}`))
    if (names.length && !names.some(name => hasTownWords(name, street, tail, whole)))
      return { town: n === 1 && !whole ? street.find(word => word.startsWith(tail)) ?? tail : tail, street: street.join(' ') }
  }
  return undefined
}

/** A street to look for in one town only: the name without the town's words, and the town. */
interface InTown { street: string, town: string }

/** Most words of a town's name that are split off a query. */
const MAX_TAIL_WORDS = 3

/** The words of a street that name it, without its type. Undefined where it has no type, or nothing else. */
function withoutType(words: readonly string[], country: string): string | undefined {
  const types = profileFor(country)?.streetTypes
  let telling = tellingWords(words, country)
  // `crescent street montreal`, rue Crescent: a name that is a type itself, before the type.
  if (!telling.length && words.length === 2 && words.every(word => types?.has(word)))
    telling = words.slice(0, 1)
  return telling.length && words.some(word => types?.has(word)) ? telling.join(' ') : undefined
}

/**
 * The street a query names with another type than it has, and the town it ends
 * in, when no street has all its words (#311): `lombard avenue san francisco`
 * is Lombard Street, and Madrid's register has no Avenida Bravo Murillo. The
 * engine left the town out then, so the name is looked for in the town without
 * its type. Where the town was found, only there; else in each the last words
 * may name.
 */
function otherTypeTyped(reading: Hypothesis, search: StreetHypothesis, hits: readonly StreetHit[]): InTown[] {
  const words = addressWords(reading, search)
  if (hits.some(hit => hit.document.kind === 'street' && !hit.droppedTokens))
    return []
  const splits: InTown[] = []
  for (let n = 1; n <= MAX_TAIL_WORDS && n < words.length; n++) {
    const street = withoutType(words.slice(0, -n), reading.country)
    const town = words.slice(-n).join(' ')
    if (street && town.length >= MIN_TOWN_PREFIX && !/^\d|\b\d{4,}\b/.test(town))
      splits.push({ street, town })
  }
  const found = splits.flatMap(({ street, town }) => {
    const forms = [town, ...otherSpellings(town, reading.country, false)]
    const matched = forms.find(form => hits.some(({ document }) => document.kind === 'place' && (document.name === form || !!document.name_alt?.includes(form))))
    return matched ? [{ street, town: matched }] : []
  })
  return found.length ? found : splits
}

/**
 * The same address with the type the register gives any street, where the one
 * typed opens the query: `av miguel angel de quevedo` as `calle miguel angel
 * de quevedo`. Undefined where the country's register has no such habit.
 */
function underRegisterType(reading: Hypothesis, search: StreetHypothesis): string | undefined {
  const profile = profileFor(reading.country)
  const [first, ...rest] = search.text.split(' ')
  const type = first && profile?.streetTypes.has(first)
  return type && first !== profile?.registerType && profile?.registerType && tellingWords(rest, reading.country).length ? [profile.registerType, ...rest].join(' ') : undefined
}

/** Most names of towns a street is looked for in, when the town is still being typed. */
const MAX_TOWNS_ASKED = 3

/** The names a town's streets may have it under, those that start with what was typed first. */
function namesOf(town: StreetDocument, typed: string): string[] {
  const names = [...new Set([town.name, ...(town.name_alt ?? [])])]
  return [...names.filter(name => name.startsWith(typed)), ...(town.name.startsWith(typed) ? [] : [town.name])]
}

/**
 * The large town a query stops in the middle of, when nothing found is in it
 * (#285): `marszalkowska war` offered Warta and `rue de la republique mar`
 * Sainte-Marie, for the engine completes a word to a few of those that start
 * with it. Undefined when most of the streets found have the word in their
 * name: `rue du gen` is General de Gaulle's street, not one in Gennevilliers.
 * Two letters count where a street is named before them in a known country
 * (`rue victor hugo pa`), and they are no region's code (`main st il`, #394).
 */
function townBeingTyped(reading: Hypothesis, search: StreetHypothesis, hits: readonly StreetHit[], towns: BigTowns): { towns: string[], street: string } | undefined {
  if (search.prefix === false)
    return undefined
  const words = addressWords(reading, search)
  const streets = hits.filter(hit => hit.document.kind === 'street' && !hit.droppedTokens)
  for (const n of [3, 2, 1]) {
    if (n >= words.length)
      continue
    const tail = words.slice(-n).join(' ')
    const two = /^[a-z]{2}$/.test(tail) && words.length > 2 && !!(search.countries?.length || reading.spokenIn?.length)
      && !streets.some(({ document }) => document.region?.includes(tail))
    if ((tail.length < MIN_TOWN_PREFIX && !two) || !/^[a-z]/.test(tail))
      continue
    const all = towns.startingWith(tail, search.countries)
    if (!all.length)
      continue
    // `via pontida mil` is in Milano before Milwaukee (#320).
    const spoken = ({ country }: StreetDocument): boolean => !!reading.spokenIn?.includes(country)
    const found = [...all.filter(spoken), ...all.filter(town => !spoken(town))]
    const largest = new Set(namesOf(found[0]!, tail))
    const named = streets.filter(({ document }) => [document.name, ...(document.name_alt ?? [])].some(name => hasTownWords(name, words.slice(0, -n), tail, false)))
    if (named.length * 2 > streets.length || streets.some(hit => hit.document.locality.some(town => largest.has(town))))
      return undefined
    return { towns: [...new Set(found.flatMap(town => namesOf(town, tail)))].slice(0, MAX_TOWNS_ASKED), street: words.slice(0, -n).join(' ') }
  }
  return undefined
}

/**
 * The largest towns that start with all of what was typed: `mar` for Marseille
 * (#285). Also as it was typed: `fort wo` is searched as `ft wo`, as streets
 * write it, and Fort Worth is not.
 */
function townsTyped(queryText: string, reading: Hypothesis, search: StreetHypothesis, hits: readonly StreetHit[], towns: BigTowns): StreetHit[] {
  const { text, countries, kinds, proximity } = search
  if (search.prefix === false || reading.houseNumber || reading.postcode || text.length < MIN_TOWN_PREFIX || (kinds && !kinds.includes('place')))
    return []
  const known = new Set(hits.map(hit => hit.document.id))
  const begun = new Set([text, queryText].flatMap(typed => towns.startingWith(typed, countries).slice(0, MAX_TOWNS_ASKED)))
  return [...begun].filter(town => !known.has(town.id)).map(document => ({
    document,
    textScore: 1,
    typos: 0,
    ...(proximity ? { distanceMeters: haversineMeters(proximity, document.location) } : {}),
  }))
}

/** Longest name of a region in words, as far as one being typed is looked for. */
const MAX_REGION_WORDS = 3

/** With no more streets than this found, a place and its region are looked for whatever region it is. */
const FEW_STREETS = 5

/**
 * The town a query names in full before the word being typed, which may begin
 * its region (#291): the engine never completes a region, so once a street of
 * Rafína began with `att`, `rafina att` offered that street and never Rafína,
 * Attica. None when no street of a town called that was found, for then
 * the engine left words out and has the town, and when the word is whole in a
 * street's name: `springfield main` is Main Street, not Springfield in Maine.
 * A region's code (`chicago il`) is whole as it stands, and the streets found
 * need not be in the town: Illinois has a Chicago Road in many others. Nor for
 * a name typed twice, the town and its region of the same name (`madrid
 * madrid`): the streets found are Avenida Madrid in every town but Madrid.
 * Nor where the word begins a region of the country that is known: `devnya var`
 * finds streets called Devnya in Varna, and none in Devnya. There a town that
 * nothing found has as typed may be `misspelt`: `murcm vila real`. Nor where
 * few streets were found, wherever the word leads: `portimão fa` finds one, in
 * Famões, and never Portimão in Faro (#411). Then it is every way to part the
 * words, `vila real de santo antónio fa` too. Two letters are enough where the
 * streets found lie in a town called that: `mértola be` finds those that begin
 * with `be` there, and Mértola is in Beja. And where they lie in a town that
 * the region is called after: `estói fa` finds each Rua Estói in Faro, which
 * have no region of their own (#413).
 */
function townsBeforeRegion(reading: Hypothesis, search: StreetHypothesis, hits: readonly StreetHit[], towns?: BigTowns): Array<{ town: string, region: string | readonly string[], countries?: readonly string[], code?: string, misspelt?: boolean }> {
  if (reading.houseNumber || reading.postcode)
    return []
  const words = search.text.split(' ')
  const found: Array<{ town: string, region: string | readonly string[], countries?: readonly string[], code?: string, misspelt?: boolean }> = []
  if (words.length > 1) {
    const last = words.at(-1)!
    const own = regionsOfCode(last, reading.country)
    if (own.length && (!search.countries?.length || search.countries.includes(reading.country)))
      return [{ town: words.slice(0, -1).join(' '), region: own }]
    // Unscoped or multi-country searches (`zürich zh`, `lausanne vd`, `münchen by`, #460):
    // `reading.country` defaults to US, so also look up countries that recognise the trailing code
    // without suppressing prefix-region lookups for other countries (e.g. `mértola be` in Portugal).
    const matches = countriesOfRegionCode(last, search.countries)
    if (matches.length) {
      found.push({
        town: words.slice(0, -1).join(' '),
        region: [...new Set(matches.flatMap(m => m.regions))],
        countries: matches.map(m => m.country),
        code: last,
      })
    }
  }
  const half = words.slice(0, words.length / 2).join(' ')
  // Not where the double name is the name: Baden-Baden, Walla Walla.
  if (half.length >= MIN_REGION_PREFIX && search.text === `${half} ${half}` && !hits.some(({ document }) => document.name === search.text || !!document.name_alt?.includes(search.text)))
    return [...found, { town: half, region: half }]
  if (search.prefix === false)
    return found
  const streets = hits.filter(hit => hit.document.kind === 'street' && !hit.droppedTokens)
  const types = profileFor(reading.country)?.streetTypes
  // As typed: `särna dala` is no Sannå Dalavägen. The type a name opens with is not what it is called: the `ave` of `gafanha ave` begins Aveiro, whatever avenues Gafanha has.
  const called = streets.filter(hit => !hit.typos).flatMap(({ document }) => [document.name, ...(document.name_alt ?? [])]).map((name) => {
    const own = name.split(' ')
    return own.length > 1 && types?.has(own[0]!) ? own.slice(1).join(' ') : name
  })
  // Looking for a place by its name costs little, and it has to lie in that region: any will do where few streets were
  // found and none of them is named in full, as in `masti tee laeva küla`, nor any street typed (`grafton street dublin`).
  const few = !words.some(word => types?.has(word)) && streets.length > 0 && streets.length <= FEW_STREETS && !streets.some(({ document }) => [document.name, ...(document.name_alt ?? [])].some(name => ` ${search.text} `.includes(` ${name} `)))
  for (let n = Math.min(MAX_REGION_WORDS, words.length - 1); n > 0; n--) {
    const town = words.slice(0, -n).join(' ')
    const region = words.slice(-n).join(' ')
    const inRegion = streets.some(hit => !!hit.document.region?.some(name => name.startsWith(region)))
    const inTown = streets.some(hit => hit.document.locality.includes(town))
    const inCapital = !!towns?.hasRegionLike(region, reading.country) && streets.some(hit => hit.document.locality.some(name => name.startsWith(region) && towns.hasRegionLike(name, reading.country)))
    if (region.length < MIN_REGION_PREFIX) {
      // Two letters begin many words: not a street's type, nor the next word of a name (`regent st`).
      if (n > 1 || !/^[a-z]{2}$/.test(region) || town.length < MIN_REGION_PREFIX || types?.has(region) || !(few || inRegion || inTown || inCapital) || called.some(name => ` ${name}`.includes(` ${search.text}`)))
        continue
    }
    const known = inRegion || inTown || !!towns?.hasRegionLike(region, reading.country)
    if (!known && !few)
      continue
    if (called.some(name => ` ${name} `.includes(` ${region} `))) {
      if (known)
        break
      continue
    }
    const typed = town.split(' ').every(word => hits.some(({ document }) => [document.name, ...(document.name_alt ?? []), ...document.locality].some(text => ` ${text} `.includes(` ${word} `))))
    // By its name as typed too, where a letter may be wrong: the engine tries that only when nothing has it.
    found.push({ town, region, misspelt: !typed && known })
    if (known)
      break
  }
  return found
}

/** Most towns that are asked for because the streets found lie in them. */
const MAX_TOWNS_OF_STREETS = 2

/**
 * The towns the streets found lie in, where the query is the beginning of
 * their name (`san gil`) or has a letter wrong (`zejtuo`), alone or with their
 * region (`jonkoping jonkkoping`), and the town itself was not found: its
 * streets fill the page (#358). Not where most of what was found is called so: `spri`
 * is Spring Street before it is a town.
 */
function townsOfStreets(queryText: string, reading: Hypothesis, search: StreetHypothesis, hits: readonly StreetHit[], towns?: BigTowns): string[] {
  const words = queryText.split(' ')
  if (reading.houseNumber || reading.postcode || queryText.length < MIN_TOWN_PREFIX || words.length > MAX_TOWN_WORDS || hits.some(hit => meansTown(queryText, hit.document)))
    return []
  const streets = hits.filter(hit => hit.document.kind !== 'place')
  const named = streets.filter(({ document }) => [document.name, ...(document.name_alt ?? [])].some(name => ` ${name}`.includes(` ${queryText}`)))
  if (!streets.length || named.length * 2 > streets.length)
    return []
  const fits = (town: string): boolean => {
    if ((search.prefix !== false && town.startsWith(queryText)) || (queryText.length >= MIN_WHOLE_TOWN && editDistance(queryText, town, 1) === 1))
      return true
    const length = town.split(' ').length
    const region = words.slice(length).join(' ')
    const typed = words.slice(0, length).join(' ')
    return region.length >= MIN_REGION_PREFIX && !!towns?.hasRegionLike(region, reading.country) && (typed === town || (typed.length >= MIN_WHOLE_TOWN && editDistance(typed, town, 1) === 1))
  }
  return [...new Set(streets.flatMap(hit => hit.document.locality))].filter(fits).slice(0, MAX_TOWNS_OF_STREETS)
}

/** Least letters of a word that is looked for as a town although nothing found has it in full. */
const MIN_WHOLE_TOWN = 5

/** Most words of a query that may be the name of a town: `santa cruz de tenerife`, `villeneuve saint georges sur seine`. */
const MAX_TOWN_WORDS = 5

/**
 * The query, when it can be a town's whole name and no place of that name was
 * found (#310): the engine offers the most important of what has the words, and
 * the streets of Dornbirn all have them, in their town. Not while the last
 * word is being typed, which nothing found has in full, and with a street type
 * in it (`spring valley`, `rue de rivoli`) only where a street found lies in a
 * town called that. Nor when the query is a street found and its town:
 * `springfield main`. Where streets are written in one word, a town's name is
 * seldom whole in theirs: `kempten` finds Kemptener Straße (#312). Where
 * nothing found has the last word, the small words may be what is wrong, and
 * the town is looked for by the others (`text`): `frankfurt an der oder` (#332).
 * Beside a postcode the index does not have (`besideCode`), it is a town;
 * where nothing was found, `townOf` looks for it.
 */
function townNamed(queryText: string, reading: Hypothesis, hits: readonly StreetHit[], besideCode = false): { town: string, text?: string } | undefined {
  const words = queryText.split(' ')
  if (reading.houseNumber || (reading.postcode && !besideCode) || queryText.length < MIN_TOWN_PREFIX || words.length > MAX_TOWN_WORDS)
    return undefined
  const namesOf = ({ document }: StreetHit): string[] => [document.name, ...(document.name_alt ?? [])]
  const called = hits.filter(hit => hit.document.kind === 'place' && namesOf(hit).includes(queryText))
  // One small place of that name may hide a town that goes by it: Neustadt is a part of Hamburg too (#312).
  if (called.length)
    return !besideCode && words.length === 1 && called.every(hit => hit.document.importance < NAMED_CITY_IMPORTANCE) ? { town: queryText } : undefined
  if ((besideCode && hits.length) || hits.some(hit => hit.document.locality.includes(queryText)))
    return { town: queryText }
  const types = profileFor(reading.country)?.streetTypes
  if (words.length > 1 && words.some(word => types?.has(word)))
    return undefined
  const isAddress = hits.some(hit => hit.document.locality.some((town) => {
    const street = queryText.startsWith(`${town} `) ? queryText.slice(town.length + 1) : queryText.endsWith(` ${town}`) ? queryText.slice(0, -town.length - 1) : ''
    return street && namesOf(hit).some(name => ` ${name} `.includes(` ${street} `))
  }))
  if (isAddress)
    return undefined
  const last = words.at(-1)!
  if (words.length === 1 && last.length >= MIN_WHOLE_TOWN && hits.length && profileFor(reading.country)?.compoundSuffixes.length)
    return { town: queryText }
  if (hits.some(hit => [...namesOf(hit), ...hit.document.locality].some(name => ` ${name} `.includes(` ${last} `))))
    return { town: queryText }
  const text = tellingTownName(queryText, profileFor(reading.country)?.languages ?? [])
  return text !== queryText && last.length >= MIN_TOWN_PREFIX ? { town: queryText, text } : undefined
}

export async function suggest(request: SuggestRequest, deps: SuggestDeps, config: SuggestConfig = DEFAULT_SUGGEST_CONFIG): Promise<SuggestOutcome> {
  const now = deps.now ?? (() => performance.now())
  const start = now()
  const timings: SuggestOutcome['timings'] = {}
  let mark = start
  const lap = (stage: SuggestStage): void => {
    const t = now()
    timings[stage] = t - mark
    mark = t
  }
  const empty = (): SuggestOutcome => ({ body: { results: [], attribution: deps.attribution([]) }, timings, degraded: false })

  const q = request.q.trim()
  if (q.length < config.minLength)
    return empty()
  const { params } = request

  // A coordinate or plus code is answered from the point and never searched as text (#150).
  const location = parseLocationInput(q)
  if (location) {
    lap('parse')
    const signal = AbortSignal.timeout(Math.max(1, config.deadlineMs - (now() - start)))
    const body = await resolveLocation(location, params, deps, { bbox: !!request.complete, signal })
    lap('format')
    return { body, timings, degraded: false, ...(deps.release ? { release: deps.release } : {}) }
  }

  // A full unit postcode (`SW1A 2AA`) is answered from Tier 2 and shown first (#156).
  const wantsPostcode = !params.types || params.types.includes('postcode')
  const units: PostcodeRecord[] = []
  let unitsDegraded = false
  if (wantsPostcode) {
    for (const reading of unitPostcodeReadings(q, params.countries)) {
      try {
        const record = await findPostcode(reading, deps)
        if (record && (!params.bbox || inBbox(record, params.bbox))) units.push(record)
      }
      catch (error) {
        if (isSlow(error)) {
          unitsDegraded = true
          continue
        }
        if (deps.degradedIndex && error instanceof IndexUnavailableError) {
          try {
            const record = await findPostcode(reading, { ...deps, index: deps.degradedIndex })
            if (record && (!params.bbox || inBbox(record, params.bbox))) units.push(record)
            unitsDegraded = true
            continue
          }
          catch (fallbackError) {
            if (!(fallbackError instanceof ApiError) || fallbackError.code !== 'unavailable') throw fallbackError
            unitsDegraded = true
            continue
          }
        }
        if (!(error instanceof ApiError) || error.code !== 'unavailable') throw error
        unitsDegraded = true
      }
    }
  }
  // A whole area code (`EH2`, #26), alone or with its town (`10115 berlin`, #288), answered from its Tier 1 document and shown first like a unit.
  if (wantsPostcode && units.length === 0 && !params.types?.every(t => t === 'postcode')) {
    const areasIn = async (index: StreetIndex): Promise<PostcodeRecord[]> =>
      (await findAreas(areaPostcodeReadings(q, params.countries), areasWithTown(foldText(q), params.countries), index, request.complete))
        .filter(record => !params.bbox || inBbox(record, params.bbox))
    try {
      units.push(...await areasIn(deps.index))
    }
    catch (error) {
      if (!isSlow(error)) {
        if (!deps.degradedIndex || !(error instanceof IndexUnavailableError)) throw error
        units.push(...await areasIn(deps.degradedIndex))
      }
      unitsDegraded = true
    }
  }
  if (params.types?.every(t => t === 'postcode'))
    return suggestPostcodes(q, request, deps, config, { units, degraded: unitsDegraded, timings, lap, remaining: () => Math.max(1, config.deadlineMs - (now() - start)) })

  // Category search (#151): e.g. "coffee near me" or "pharmacy". Only when
  // the release serves points of interest and the request searches them
  // (named in `types`, or in this team's default: app/Search/poiAccess.ts),
  // so it is opt-in and paid like every other POI result, and only for a
  // query that is purely a category phrase. Forward geocoding (`complete`)
  // without a location has no place to answer with, so it searches the text.
  const allowsPoi = !!config.poi && !!params.types?.includes('poi')
  const located = !!(params.proximity || params.bbox)
  const detectedCategory = allowsPoi && !params.categories?.length && (located || !request.complete) ? detectCategoryQuery(q, params.language) : null
  if (detectedCategory) {
    lap('parse')
    if (!located) {
      // Without location context, return a category suggestion rather than an arbitrary global POI list (#151).
      lap('format')
      return {
        body: {
          results: [{
            id: `mhq:category:${detectedCategory.id}`,
            text: detectedCategory.label,
            center: { lat: 0, lng: 0 },
            placeType: 'poi',
            relevance: 1,
            properties: {
              id: `mhq:category:${detectedCategory.id}`,
              name: detectedCategory.label,
              type: 'category',
              category: detectedCategory.id,
              suggestion_kind: 'category',
            },
          }],
          attribution: deps.attribution([]),
        },
        timings,
        degraded: false,
        ...(deps.release ? { release: deps.release } : {}),
      }
    }
    const signal = AbortSignal.timeout(Math.max(1, config.deadlineMs - (now() - start)))
    const { hitLists: [poiHits], degraded: categoryDegraded } = await searchTier1(deps, [{
      text: '',
      kinds: ['poi'],
      categories: [detectedCategory.id],
      ...(params.countries ? { countries: params.countries } : {}),
      ...(params.proximity ? { proximity: params.proximity } : {}),
      ...(params.proximity && config.categoryRadiusMeters !== undefined ? { radiusMeters: config.categoryRadiusMeters } : {}),
      ...(params.bbox ? { bbox: params.bbox } : {}),
      limit: params.limit,
    }], { signal, cutoffMs: Math.max(1, config.deadlineMs - (now() - start)) })
    lap('tier1')
    const filtered = params.bbox ? (poiHits ?? []).filter(h => inBbox(h, params.bbox!)) : (poiHits ?? [])
    // Order strictly by ascending distance when proximity is given (#151).
    const ordered = [...filtered].sort((a, b) => {
      if (a.distanceMeters !== undefined && b.distanceMeters !== undefined && a.distanceMeters !== b.distanceMeters)
        return a.distanceMeters - b.distanceMeters
      return b.document.importance - a.document.importance
    }).slice(0, params.limit)
    const formatted = formatResults(
      ordered.map((hit, idx) => ({
        document: hit.document,
        id: encodeFeatureId({ kind: 'poi', id: hit.document.id }),
        source: hit.document.source ?? 'overture-places',
        relevance: Math.max(0.5, 1 - idx * 0.05),
      })),
      deps.attribution([...new Set(ordered.map(h => h.document.source ?? 'overture-places'))]),
      { bbox: !!request.complete, ...(params.language ? { language: params.language } : {}) },
    )
    lap('format')
    return { body: formatted, timings, degraded: categoryDegraded, ...(deps.release ? { release: deps.release } : {}) }
  }

  // 1. Parse into at most two readings.
  const context = {
    ...(params.countries ? { countries: params.countries } : {}),
    ...(params.proximity ? { proximity: params.proximity } : {}),
    ...(params.biasCountry ? { ipCountry: params.biasCountry } : {}),
    ...(deps.towns ? { towns: deps.towns } : {}),
    limit: config.candidatesPerHypothesis,
  }
  const hypotheses = buildHypotheses(tokenize(q), context)
  // The query's words, with the region that closes it as it is searched: `milano` for `Milano (MI)`.
  const typedText = asRead(foldText(profileFor(hypotheses[0]?.country ?? '')?.joinsVowelMarks ? withoutVowelMarks(q) : q), hypotheses[0]?.closing)
  const wantsAddress = !params.types || params.types.includes('address')
  // Searched along with them, and an answer only where the village has a house of that name (#293).
  const houses = wantsAddress ? namedHouses(request.q, hypotheses[0], context) : []
  if (request.complete) {
    for (const h of [...hypotheses, ...houses]) h.search.prefix = false
  }
  lap('parse')
  if (!hypotheses.length && !units.length)
    return empty()
  // Only houses are wanted and no reading has a number or a house's name: no street found could be an answer (#343).
  if (params.types?.every(type => type === 'address') && !units.length && !houses.length && !hypotheses.some(h => h.houseNumber))
    return empty()

  const kinds = kindsFor(params.types, config)
  const wantsStreet = !params.types || params.types.includes('street')
  const toSearch = (h: Hypothesis): StreetHypothesis => ({
    limit: config.candidatesPerHypothesis,
    ...h.search,
    ...(kinds && !isOnlyHouse(h) ? { kinds } : {}),
    ...(params.categories?.length ? { categories: params.categories } : {}),
    ...(params.proximity ? { proximity: params.proximity } : {}),
    ...(params.bbox ? { bbox: params.bbox } : {}),
  })
  const searches = hypotheses.map(toSearch)
  /** The town typed beside a postcode the index does not have: `80331 münchen` (#288). */
  const townOfPostcode = !units.length && hypotheses[0]?.postcode && !hypotheses[0].houseNumber ? besidePostcode(typedText, hypotheses[0].postcode) : undefined

  // 2. Tier 1, within what is left of the deadline (falling back to on-disk prefix index in degraded mode, #9).
  const remaining = (): number => Math.max(1, config.deadlineMs - (now() - start))
  const signal = AbortSignal.timeout(remaining())
  const engine: EngineRound[] = []
  const explain = { ...(request.debug ? { explain: true } : {}), ...(request.engine ? { onEngineSearches: (round: EngineRound) => void engine.push(round) } : {}) }
  const tier1Result = await searchTier1(deps, [...searches, ...houses.map(toSearch)], { signal, cutoffMs: remaining(), ...explain })
  const villages = tier1Result.hitLists.slice(searches.length)
  const marked = (lists: StreetHit[][]): StreetHit[][] => lists.map((list, i) => hypotheses[i]!.reason === 'without-postcode' ? list.map(hit => missingPostcode(hit, hypotheses[i]!)) : hypotheses[i]!.nameWords ? list.map(hit => missingName(hit, hypotheses[i]!)) : list)
  const firstLists = marked(tier1Result.hitLists.slice(0, searches.length))
  let hitLists = belowPostcode(firstLists.map((list, i) => lackingPostcode(list, hypotheses[i]!, searches[i]!)), hypotheses, searches)
  let townsDegraded = false
  // "grafton street dublin ireland": a hit that had to leave out `ireland` is
  // no sign that it is a word of the address, so the country decides (#264).
  const found = (list: StreetHit[], i: number): StreetHit[] => hypotheses[i]!.countryAsWord ? list.filter(hit => !hit.droppedTokens) : list
  // Nothing has all the words typed: a typo is only tried as the few most
  // common words of all countries, so ask again where the street's language is
  // spoken (#320: `via di mone tarpeo roma`). Of the streets elsewhere, only
  // those in the town typed are left: `roberta hira iela` is no Rue Jean Robert
  // Hira, while Santa Barbara has a Calle Real. And ask without the small words:
  // `avenida de los insurgentes sur` is Avenida Insurgentes Sur (#325). This
  // time a word of four letters may have a typo too: `mian street` (#326), and
  // a shortened word is asked for in its other form: `gl. kongevej` (#333). Nor
  // may the register have all of the town's name: `bernau bei berlin` (#337),
  // or the postcode typed: `hafenstraße 5 31582 nienburg` (#345), or as much
  // of a first name: `jono dailidės g.` is J. Dailidės g. (#346).
  // The street at the postcode typed is the answer, whatever its town is called: no more searches (#339).
  // So is the one that has all the words but the name before it (#341).
  const settled = hitLists.some((list, i) => list.some(hit => isAtPostcode(hit, hypotheses[i]!, searches[i]!.prefix !== false, deps.towns)
    || (!!hypotheses[i]!.nameWords && hit.droppedTokens === hypotheses[i]!.nameWords && hit.document.kind === 'street')))
  const again = !tier1Result.degraded && !settled && hitLists.every((list, i) => list.every(hit => !hasAllWords(hit, hypotheses[i]!, searches[i]!)))
    ? searches.flatMap((typed, i): AskedAgain[] => {
        const { spokenIn } = hypotheses[i]!
        const search = { ...typed, shortTypos: true, ...(spokenIn ? { countries: spokenIn } : { dropTokens: false }) }
        const text = withoutLinkWords(typed, hypotheses[i]!.country)
        const { country, alsoIn } = hypotheses[i]!
        const towns = shorterTowns(typed.text, hypotheses[i]!.country)
        const noPostcode = withoutPostcode(hypotheses[i]!, typed.text)
        // `an d. springlake 59590 geseke`: a register without the postcode typed can have another spelling as well.
        const spellings = [...new Set([country, ...(alsoIn ? [alsoIn] : [])].flatMap(code => otherSpellings(noPostcode ?? typed.text, code, typed.prefix !== false)))]
        // `main st buffalo new york`: streets have the state's code (#442).
        const inState = withRegionCode(typed.text, country)
        const spelled = spelledAtPostcode(hypotheses[i]!, typed)
        const names = otherNames(typed.text, hypotheses[i]!.country)
        const spare = spareWords(typed.text, hypotheses[i]!.country)
        // `2800 broadway st mt vernon 62864`: Broadway at that postcode or in that town, which has no type or another (#371).
        const named = otherTypes(typed.text.split(' '), hypotheses[i]!.postcodeWord, country)
        // `durango 200 roma norte 06700 cuauhtemoc cdmx`: no street has its colonia (#434).
        const around = asksForRest(hypotheses[i]!) ? hypotheses[i]!.withoutNeighbourhood ?? [] : []
        return [...spelled.map(spelled => ({ i, spelled, search: { ...search, text: spelled.text, prefix: false, typos: false, dropTokens: false } })), ...around.map(around => ({ i, around, search: { ...search, text: around.text, dropTokens: false } })), ...named.map(there => ({ i, there, search: { ...search, text: there.text, prefix: false, typos: false, dropTokens: false } })), ...spare.map(spare => ({ i, spare, search: { ...search, text: spare.text, dropTokens: false } })), ...names.map(named => ({ i, named, search: { ...search, text: named.text, dropTokens: false } })), ...(noPostcode ? [{ i, noPostcode: true as const, search: { ...search, text: noPostcode, dropTokens: false } }] : []), ...towns.map(shorter => ({ i, shorter, search: { ...search, text: shorter.text, dropTokens: false, ...(shorter.site.length ? { prefix: false } : {}) } })), ...(inState ? [{ i, search: { ...search, text: inState, dropTokens: false } }] : []), ...spellings.map(text => ({ i, ...(noPostcode ? { noPostcode: true as const } : {}), search: { ...search, text, dropTokens: false } })), ...(text ? [{ i, search: { ...search, text, dropTokens: false } }] : []), ...(spokenIn || hasShortWord(typed) ? [{ i, search }] : [])]
      })
    : tier1Result.degraded || settled ? [] : atPostcodeSpelled(hypotheses, searches, hitLists).map(({ i, text }): AskedAgain => ({ i, search: { ...searches[i]!, text, typos: false, dropTokens: false } }))
  if (again.length) {
    try {
      const there = await searchTier1(deps, again.map(({ search }) => search), { signal, cutoffMs: remaining(), ...explain })
      const known = there.hitLists.map((hits, n) => {
        const { i, search, shorter, noPostcode, named, spare, there, around, spelled } = again[n]!
        const list = search.text === searches[i]!.text ? hits : asTyped(hits)
        if (spelled) {
          const reading = { ...hypotheses[i]!, search: { ...hypotheses[i]!.search, text: spelled.whole } }
          return list.filter(hit => isAtPostcode(hit, reading, searches[i]!.prefix !== false, deps.towns)).map(hit => lackingWords(hit, searches[i]!, spelled.after))
        }
        if (around)
          return list.filter(hit => hit.document.kind === 'street' && !hit.droppedTokens && fitsNeighbourhood(hit.document, around, search.prefix !== false)).map(hit => lackingWords(hit, searches[i]!, around.left))
        if (there) {
          return list.flatMap((hit) => {
            const lacks = hit.document.kind === 'street' ? there.lacks(hit.document) : undefined
            return lacks === undefined ? [] : [lackingWords(hit, searches[i]!, lacks)]
          })
        }
        if (spare)
          return list.filter(hit => hit.document.kind === 'street' && spare.fits(hit.document)).map(hit => lackingWords(hit, searches[i]!, 1))
        if (named)
          return list.flatMap((hit) => {
            const fits = otherNameFits(hit.document, searches[i]!.text, named)
            return fits ? [lackingWords(hit, searches[i]!, fits < 1 ? Math.max(1, named.without) : 0)] : []
          })
        if (noPostcode)
          return nearPostcode(list, hypotheses[i]!.postcodeWord!).map(hit => missingPostcode(hit, hypotheses[i]!))
        return shorter ? list.filter(hit => isInShorterTown(hit.document, shorter)) : list
      })
      // The fewest words left out that find a street: with more, `ciudad guzman` is any town called Guzmán.
      const least = hypotheses.map((_, i) => again.findIndex(({ i: of, around }, n) => of === i && around && known[n]!.length))
      const lists = marked(hypotheses.map((_, i) => distinctHits(known.filter((_, n) => again[n]!.i === i && (!again[n]!.around || n === least[i])).flat())))
      hitLists = hitLists.map((before, i) => {
        const list = lists[i]!
        const words = addressWords(hypotheses[i]!, searches[i]!)
        // Sienkiewicza in the town typed before Henryka Sienkiewicza in another.
        const inTown = !!hypotheses[i]!.spokenIn || again.some(({ i: of, named, spare, there, around, spelled }, n) => of === i && (named || spare || there || around || spelled) && known[n]!.length)
        return distinctHits([...list, ...before.filter(hit => !inTown || !list.length || isWhereTyped(hit, words, searches[i]!.prefix !== false))])
      })
      townsDegraded = there.degraded
    }
    catch (error) {
      // What was found without them is still an answer, only not one to keep.
      if (!(error instanceof ApiError) || error.code !== 'unavailable') throw error
      townsDegraded = true
    }
  }
  // The street at the postcode is in another town than the small one typed, which may have it too: `via marconi 5 40050 castello d'argile`.
  const beside = tier1Result.degraded || !settled
    ? []
    : hypotheses.flatMap((h, i) => {
        const search = searches[i]!
        const prefix = search.prefix !== false
        const at = hitLists[i]!.filter(hit => isAtPostcode(hit, h, prefix, deps.towns))
        const text = at.length && at.every(hit => isBesideSmallTown(hit, h, prefix, deps.towns)) ? withoutPostcode(h, search.text) : undefined
        return text ? [{ i, at, search: { ...search, text, typos: false, dropTokens: false } }] : []
      })
  if (beside.length) {
    try {
      const more = await searchTier1(deps, beside.map(({ search }) => search), { signal, cutoffMs: remaining(), ...explain })
      townsDegraded ||= more.degraded
      beside.forEach(({ i, at }, n) => {
        const best = Math.max(...at.map(hit => hit.textScore))
        const inTown = more.hitLists[n]!.filter(hit => hit.document.kind === 'street' && isAround(hit, at))
          .map(hit => ({ ...hit, droppedTokens: 1, inTownTyped: true as const, textScore: Math.max(hit.textScore, best) }))
        hitLists[i] = distinctHits([...inTown, ...hitLists[i]!])
      })
    }
    catch (error) {
      // The street at the postcode is still an answer, only not one to keep.
      if (!(error instanceof ApiError) || error.code !== 'unavailable') throw error
      townsDegraded = true
    }
  }
  if (!tier1Result.degraded && !settled && (!kinds || kinds.includes('place'))) {
    const nothing = hitLists.every((list, i) => missed(found(list, i), searches[i]!.text))
    const words = addressWords(hypotheses[0]!, searches[0]!)
    const hits = hitLists.flatMap((list, i) => found(list, i))
    // `n main st quakertown pa`: Main Streets in other states are no answer, nor is any in Pennsylvania.
    const state = stateTyped(words, hypotheses[0]!.country)
    const isThere = (hit: StreetHit): boolean => state
      ? isWhereTyped(hit, state.words, false) && (!hit.droppedTokens || !!hit.inTownTyped || isInState(hit.document, state.code))
      : isWhereTyped(hit, words, searches[0]!.prefix !== false)
    if (words.length && !hits.some(isThere)) {
      const { towns, degraded: fromDisk } = await townOf(hypotheses[0]!, searches[0]!, deps, remaining(), !nothing).catch((error) => {
        // Out of time: the streets found are still an answer, only not one to keep (#262).
        if (!hits.length || !(error instanceof ApiError) || error.code !== 'unavailable') throw error
        return { towns: [], degraded: true }
      })
      townsDegraded ||= fromDisk
      const isAround = ({ document }: StreetHit): boolean => !!state && document.kind === 'street' && isInState(document, state.code)
        && towns.some(town => haversineMeters(town.document.location, document.location) <= POST_TOWN_METERS && sharesNameWord(state.words.filter(word => !town.document.name.split(' ').includes(word)), document))
      if (hits.some(isAround))
        hitLists = hitLists.map(list => list.filter(isAround))
      else if (towns.length && !hits.some(hit => isInOneOf(hit, towns, words) && (!state || isInState(hit.document, state.code))))
        hitLists = hypotheses.map((_, i) => i === 0 ? towns : [])
    }
  }
  if (!tier1Result.degraded && !settled) {
    const typedWords = addressWords(hypotheses[0]!, searches[0]!)
    const streetInTown = hitLists.some(list => list.some(hit => hit.document.kind === 'street' && isWhereTyped(hit, typedWords, searches[0]!.prefix !== false)))
    const wanted = !kinds || kinds.includes('street')
    /** Looks for the streets, each in its town alone, and returns the readings none was found for. */
    const look = async (asked: ReadonlyArray<InTown & { i: number }>): Promise<number[]> => {
      if (!asked.length)
        return []
      const unique: Array<InTown & { i: number, indices: number[] }> = []
      const byKey = new Map<string, number>()
      for (const one of asked) {
        const key = `${searches[one.i]!.countries?.join(',') ?? ''}\u0000${one.street}\u0000${one.town}`
        const at = byKey.get(key)
        if (at !== undefined) {
          unique[at]!.indices.push(one.i)
        }
        else {
          byKey.set(key, unique.length)
          unique.push({ ...one, indices: [one.i] })
        }
      }
      try {
        const more = await searchTier1(deps, unique.map(({ i, street, town }) => ({ ...searches[i]!, text: street, town, fields: ['name' as const, 'name_alt' as const], prefix: false, typos: false, dropTokens: false })), { signal, cutoffMs: remaining(), ...explain })
        townsDegraded ||= more.degraded
        const without = [...new Set(asked.map(({ i }) => i))].filter(i => unique.every((one, n) => !one.indices.includes(i) || !more.hitLists[n]!.length))
        unique.forEach(({ indices }, n) => {
          for (const i of indices)
            hitLists[i] = [...hitLists[i]!, ...more.hitLists[n]!]
        })
        return without
      }
      catch (error) {
        // The streets around the town are still an answer, only not one to keep.
        if (!(error instanceof ApiError) || error.code !== 'unavailable') throw error
        townsDegraded = true
        return []
      }
    }
    /** The towns that were begun: a street not found there may have another type, or its short words written out (`wr. str. wiener neustadt`). */
    const begun = new Map<number, InTown[]>()
    const none = await look(!wanted ? [] : searches.flatMap((search, i) => {
      const hits = hitLists[i] ?? []
      const missed = townMissed(hypotheses[i]!, search, hits)
      const typed = missed ? undefined : deps.towns && townBeingTyped(hypotheses[i]!, search, hits, deps.towns)
      const others = streetInTown ? [] : otherTypeTyped(hypotheses[i]!, search, hits)
      const street = typed && others.length ? withoutType(typed.street.split(' '), hypotheses[i]!.country) : undefined
      const twice = missed || typed ? undefined : townTypedTwice(hypotheses[i]!, search, hits)
      const asked: InTown[] = missed ? [missed] : typed ? typed.towns.map(town => ({ street: typed.street, town })) : twice ? [twice, ...others] : others
      const spelled = missed || typed || twice ? asked.flatMap(one => otherSpellings(one.street, hypotheses[i]!.country, false).map(other => ({ street: other, town: one.town }))) : []
      begun.set(i, [...(typed && street ? typed.towns.map(town => ({ street, town })) : []), ...spelled])
      return asked.map(one => ({ i, ...one }))
    }))
    await look(none.flatMap(i => (begun.get(i) ?? []).map(one => ({ i, ...one }))))
  }
  if (!tier1Result.degraded && !settled && (!kinds || kinds.includes('place'))) {
    const asked = searches.flatMap((search, i) => {
      const hits = hitLists[i] ?? []
      const typed: Array<{ town: string, region?: string | readonly string[], countries?: readonly string[], code?: string, text?: string, misspelt?: boolean, ofStreets?: true } | undefined> = [
        ...townsBeforeRegion(hypotheses[i]!, search, hits, deps.towns), townNamed(townOfPostcode && i === 0 ? townOfPostcode : typedText, hypotheses[i]!, hits, i === 0 && !!townOfPostcode),
        ...townsOfStreets(typedText, hypotheses[i]!, search, hits, deps.towns).map(town => ({ town, ofStreets: true as const })),
      ]
      return typed.flatMap(name => name ? [{ i, ...name, search: { ...search, ...(name.countries ? { countries: [...name.countries] } : {}), text: name.text ?? name.town, fields: ['name' as const, 'name_alt' as const], kinds: ['place' as const], prefix: false, ...(name.misspelt ? {} : { typos: false }), dropTokens: false } }] : [])
    })
    if (asked.length) {
      try {
        const more = await searchTier1(deps, asked.map(a => a.search), { signal, cutoffMs: remaining(), ...explain })
        asked.forEach(({ i, town, region, code, misspelt, ofStreets }, n) => {
          const inRegion = (document: StreetDocument): boolean => {
            if (code)
              return !!document.region?.some(name => regionsOfCode(code, document.country).includes(name))
            return region === undefined || !!document.region?.some(name => [region].flat().some(typed => name.startsWith(typed)))
          }
          // By its exact name, or as the query means it with a letter wrong in the town or its region.
          const named = more.hitLists[n]!.filter(({ document }) => ((ofStreets || region !== undefined) && meansTown(typedText, document))
            || (!ofStreets && !misspelt && (isCalled(town, document) || goesBy(town, document)) && inRegion(document)))
            // Every word typed is in it, also where the first search had it without its region.
            .map(hit => ({ ...hit, textScore: 1 }))
          const ids = new Set(named.map(hit => hit.document.id))
          hitLists[i] = [...hitLists[i]!.filter(hit => !ids.has(hit.document.id)), ...named]
        })
        townsDegraded ||= more.degraded
      }
      catch (error) {
        // The streets are still an answer, only not one to keep.
        if (!(error instanceof ApiError) || error.code !== 'unavailable') throw error
        townsDegraded = true
      }
    }
  }
  const { towns } = deps
  if (towns)
    hitLists = hitLists.map((list, i) => [...list, ...townsTyped(typedText, hypotheses[i]!, searches[i]!, list, towns)])
  // `hlavná 149 tešedíkovo`: no street of the village is found, for its houses are numbered through (#403).
  const inVillage = wantsAddress && !tier1Result.degraded && !settled && !hitLists.some((list, i) => list.some(hit => hit.document.kind === 'street' && isWhereTyped(hit, addressWords(hypotheses[i]!, searches[i]!), false)))
    ? villageHouses(addressWords(hypotheses[0]!, searches[0]!), hypotheses[0]!)
    : []
  if (inVillage.length) {
    try {
      const more = await searchTier1(deps, inVillage.map(toSearch), { signal, cutoffMs: remaining(), ...explain })
      townsDegraded ||= more.degraded
      houses.push(...inVillage)
      villages.push(...more.hitLists.map(list => list.filter(hit => isVillage(hit.document))))
    }
    catch (error) {
      // The town is still an answer, only not one to keep.
      if (!(error instanceof ApiError) || error.code !== 'unavailable') throw error
      townsDegraded = true
    }
  }
  hypotheses.push(...houses)
  hitLists.push(...villages.map((list, i) => villagesTyped(list, houses[i]!)))
  if (params.bbox)
    hitLists = hitLists.map(list => list.filter(hit => inBbox(hit, params.bbox!)))
  lap('tier1')

  // 3. Tier 2: probe the top streets of each reading that has a number (skip if addresses are excluded by `types`).
  // "Top" is the order step 4 will rank them in, less the number it is about to
  // look up: the engine's own order cuts its text match into bands by rank, so
  // a street matching every word (1600 Pennsylvania Ave NW, Washington) could
  // sit below the first `probeStreets` and never have its number found.
  const queryText = typedText
  // Streets found by another spelling agree with that one: Florence's Via Roma with `via roma firenze` (#431).
  const otherTexts = hypotheses.map(h => isOnlyHouse(h) ? h.words : h.reason === 'other-spelling' ? h.search.text : undefined)
  const isInFarLarger = towns && ((town: string, street: StreetDocument, other: StreetDocument): boolean => towns.isInFarLarger(town, street, other))
  const probeOrder = (hits: readonly StreetHit[], hypothesis: number): StreetHit[] =>
    rank(hits.map(hit => ({ hit, hypothesis })), {
      hasNumber: false,
      hasProximity: !!params.proximity,
      queryText,
      otherTexts,
      ...(isInFarLarger ? { isInFarLarger } : {}),
      limit: config.probeStreets,
      ...(config.rank ? { weights: config.rank } : {}),
    }).map(r => r.hit)
  const namesOf = ({ document }: StreetHit): string[] => [document.name, ...(document.name_alt ?? [])]
  let probes: StreetRef[] = []
  const probeKey = (id: string, hn: string): string => `${id}\u0000${hn}`
  const seen = new Set<string>()
  const addProbes = (): void => {
    hypotheses.forEach((h, i) => {
      if (!h.houseNumber)
        return
      for (const hit of probeOrder((hitLists[i] ?? []).filter(x => x.document.kind === 'street'), i)) {
        const hn = numberOnStreet(h.houseNumber, namesOf(hit), hit.document.country)
        const key = probeKey(hit.document.id, hn)
        if (seen.has(key))
          continue
        seen.add(key)
        probes.push({ id: hit.document.id, country: hit.document.country, houseNumber: hn })
      }
    })
  }
  if (wantsAddress)
    addProbes()
  const matches = new Map<string, NonNullable<StreetLookup & { status: 'ok' }>['streets'][number]>()
  let degraded = false
  let release: string | undefined = deps.release
  const lookUp = async (): Promise<void> => {
    if (!probes.length)
      return
    const lookup = deps.store ? await deps.store.lookupStreets(probes) : { status: 'unavailable' as const, reason: 'closed' as const }
    if (lookup.status === 'ok') {
      release = lookup.release || release
      lookup.streets.forEach((s, i) => matches.set(probeKey(s.id, probes[i]!.houseNumber!), s))
    }
    else {
      degraded = true
    }
  }
  await lookUp()
  // The number itself, also with a letter that was not typed.
  const hasHouse = (street: ReturnType<typeof matches.get>): boolean => !!street?.match && street.match.exact.length + street.match.sameNumber.length > 0
  // No street of the typed type has the house: the one the register calls by its usual type may.
  if (wantsAddress && !degraded && !tier1Result.degraded && ![...matches.values()].some(hasHouse)) {
    const renamed = searches.flatMap((search, i) => {
      const reading = hypotheses[i]!
      if (!reading.houseNumber)
        return []
      const text = underRegisterType(reading, search)
      // `Via Carlo Alberto 133 Canicattì` matches `Via Generale Carlo Alberto Dalla Chiesa`, which lacks 133, while `Viale Carlo Alberto` has it (#363).
      // Only when no street of the typed name itself was found: `Lombard Ave 500` in San Francisco does not jump to Lombard Street when Lombard Ave exists.
      const searchWords = search.text.split(' ')
      const hasExactName = (hitLists[i] ?? []).some(({ document }) =>
        document.kind === 'street' && [document.name, ...(document.name_alt ?? [])].some(name => nameInQuery(searchWords, name)),
      )
      const matchedTowns = new Set((hitLists[i] ?? []).filter(hit => hit.document.kind === 'street').flatMap(hit => hit.document.locality))
      const byType = again.length || hasExactName
        ? []
        : (() => {
            const found = otherTypes(searchWords, reading.postcodeWord, reading.country)
            return found.length || reading.postcodeWord ? found : otherTypesInTown(addressWords(reading, search), reading.country, matchedTowns)
          })()
      const asked: Array<{ text: string, fits?: (street: StreetDocument) => boolean }> = [
        ...(text ? [{ text }] : []),
        // Griffith has a North Cline Avenue, and 1901 is on Cline Avenue (#371). Where no street has all the words, they were tried already.
        ...(again.length ? [] : spareWords(search.text, reading.country)),
        ...byType.map(there => ({ text: there.text, fits: (street: StreetDocument) => there.lacks(street) !== undefined })),
      ]
      return asked.map(({ text, fits }) => ({ i, fits, search: { ...search, text, kinds: ['street' as const], ...(fits ? { prefix: false } : {}), typos: false, dropTokens: false } }))
    })
    if (renamed.length) {
      try {
        const more = await searchTier1(deps, renamed.map(r => r.search), { signal, cutoffMs: remaining(), ...explain })
        const known = new Set(hitLists.flat().map(hit => hit.document.id))
        const found = renamed.map(({ fits }, n) => more.hitLists[n]!.filter(hit => !known.has(hit.document.id) && (!fits || fits(hit.document)) && (!params.bbox || inBbox(hit, params.bbox))))
        townsDegraded ||= more.degraded
        const before = hitLists
        hitLists = hitLists.map(() => [])
        renamed.forEach(({ i }, n) => { hitLists[i] = distinctHits([...hitLists[i]!, ...found[n]!]) })
        probes = []
        addProbes()
        hitLists = before
        await lookUp()
        // Only those that have the house: the others are streets nobody asked for.
        renamed.forEach(({ i, fits }, n) => {
          const number = hypotheses[i]!.houseNumber!
          const withHouse = found[n]!.filter(hit => hasHouse(matches.get(probeKey(hit.document.id, numberOnStreet(number, namesOf(hit), hit.document.country)))))
          // The only street of that name there with the house is the one meant, before one of the direction typed without it.
          hitLists[i] = distinctHits([...hitLists[i]!, ...withHouse.map(hit => fits ? { ...hit, textScore: 1 } : hit)])
        })
      }
      catch (error) {
        // The streets found are still an answer, only not one to keep.
        if (!(error instanceof ApiError) || error.code !== 'unavailable') throw error
        townsDegraded = true
      }
    }
  }
  lap('tier2')

  // 4. Resolve and rank everything together.
  const candidates: RankCandidate[] = []
  const FEW_UNITS_AUTO_EXPAND = 5
  hypotheses.forEach((h, i) => {
    for (const hit of hitLists[i] ?? []) {
      const hn = h.houseNumber ? numberOnStreet(h.houseNumber, namesOf(hit), hit.document.country) : undefined
      let resolution: Resolution | undefined
      let numberUnknown = false
      let matchedUnit: string | undefined
      let expandedUnits: Array<{ unit: string, location: { lat: number, lng: number } }> | undefined
      if (wantsAddress && hn && hit.document.kind === 'street') {
        const found = matches.get(probeKey(hit.document.id, hn))
        // Looked up and not in the store: no house number of this street is known. Nor is one known to be missing where none was typed.
        numberUnknown = !!found && (!found.found || found.addresses === 0 || hn === NO_NUMBER)
        const docProfile = profileFor(hit.document.country)
        resolution = resolveHouseNumber({
          match: found?.found ? found.match ?? null : null,
          houseNumber: hn,
          hasUnit: !!h.unit,
          hyphenedFlats: docProfile?.unitStyle === 'flat',
          street: hit.document.location,
          geometry: found?.geometry,
          streetBbox: hit.document.bbox,
          maxInterpolationGapMeters: config.maxInterpolationGapMeters,
          maxNeighbourGapMeters: docProfile?.maxInterpolationGapMeters,
        })
        const entryUnits = resolution.entry?.units
        if (h.unit && resolution.numberHit !== 'none') {
          const unitVal = h.unit.value.trim()
          if (entryUnits?.length) {
            if (!unitVal) {
              // User typed a trailing designator (`10 Main St apt`): offer the building's units (#147).
              expandedUnits = entryUnits.slice(0, params.limit).map(u => ({
                unit: u.unit,
                location: { lat: toDegrees(u.latE6), lng: toDegrees(u.lngE6) },
              }))
            }
            else {
              const matched = matchUnit(entryUnits, unitVal)
              if (matched.exact) {
                matchedUnit = matched.exact.unit
                resolution = { ...resolution, location: { lat: toDegrees(matched.exact.latE6), lng: toDegrees(matched.exact.lngE6) } }
              }
              else if (!request.complete && matched.prefix.length > 0) {
                expandedUnits = matched.prefix.slice(0, params.limit).map(u => ({
                  unit: u.unit,
                  location: { lat: toDegrees(u.latE6), lng: toDegrees(u.lngE6) },
                }))
              }
              else {
                matchedUnit = typedUnit(h, hit.document.country)
              }
            }
          }
          else if (unitVal) {
            matchedUnit = typedUnit(h, hit.document.country)
          }
        }
        else if (resolution.unit) {
          matchedUnit = resolution.unit.unit
        }
        else if (!h.unit && !request.complete && resolution.numberHit === 'exact' && entryUnits?.length && entryUnits.length <= FEW_UNITS_AUTO_EXPAND && (entryUnits.length > 1 || resolution.entry?.isAddress)) {
          // Small multi-unit building: offer base address plus its units as follow-up suggestions (#147). The only flat a
          // house is known by tells nothing apart: `531 Pennsylvania Avenue # 1` is the house (#448).
          expandedUnits = entryUnits.map(u => ({
            unit: u.unit,
            location: { lat: toDegrees(u.latE6), lng: toDegrees(u.lngE6) },
          }))
        }
      }
      if (isOnlyHouse(h) && resolution?.numberHit !== 'exact')
        continue
      const isAddress = Boolean(resolution && resolution.numberHit !== 'none')
      if (hit.document.kind === 'street') {
        if (isAddress && !wantsAddress)
          continue
        if (!isAddress && !wantsStreet)
          continue
      }
      if (expandedUnits?.length && resolution) {
        // The building comes first when no flat was typed, whether the register lists it or only its flats (#448).
        if (!h.unit)
          candidates.push({ hit, hypothesis: i, resolution })
        for (const u of expandedUnits)
          candidates.push({ hit, hypothesis: i, resolution: { ...resolution, location: u.location }, unit: u.unit })
      }
      else {
        candidates.push({ hit, hypothesis: i, ...(resolution ? { resolution } : {}), ...(numberUnknown ? { numberUnknown } : {}), ...(matchedUnit ? { unit: matchedUnit } : {}) })
      }
    }
  })
  const typedNumber = hypotheses[0]?.houseNumber
  // The house in the village typed, and not the same street and number in other towns.
  const inVillages = candidates.filter(c => hypotheses[c.hypothesis!]!.reason === 'village-house')
  const ranked = rank(inVillages.length ? [...inVillages, ...candidates.filter(c => c.hit.document.kind !== 'street')] : candidates, {
    hasNumber: wantsAddress && (hypotheses.some(h => !!h.houseNumber && !isOnlyHouse(h)) || candidates.some(c => isOnlyHouse(hypotheses[c.hypothesis!]!))),
    ...(typedNumber ? { number: `${typedNumber.number}${typedNumber.suffix}` } : {}),
    hasProximity: !!params.proximity,
    queryText,
    ...(townOfPostcode ? { town: townOfPostcode } : {}),
    otherTexts,
    ...(isInFarLarger ? { isInFarLarger } : {}),
    limit: params.limit,
    shown: true,
    ...(config.rank ? { weights: config.rank } : {}),
    ...(request.debug ? { debug: true } : {}),
  })
  lap('rank')

  // 5. Format with each result's own country profile, unit postcodes first.
  const sources = new Set<string>(units.map(u => u.source))
  const publicIds: string[] = []
  const results: ResultCandidate[] = units.map(u => postcodeCandidate(u))
  // An area shown first is not listed again among the text results.
  const shownAreas = new Set(units.filter(u => u.level === 'area').map(u => u.document.id))
  const textResults: ResultCandidate[] = ranked.filter(r => !shownAreas.has(r.hit.document.id)).slice(0, Math.max(0, params.limit - units.length)).map((r) => {
    const res = r.resolution
    const hit = res && res.numberHit !== 'none'
    const doc = r.hit.document
    const id = hit && res.houseNumber
      ? encodeFeatureId({ kind: 'address', id: doc.id, number: res.houseNumber, ...(r.unit ? { unit: r.unit } : {}) })
      : encodeFeatureId({ kind: doc.kind, id: doc.id })
    const source = res?.sources[0] ?? r.hit.document.source ?? 'mapshq'
    sources.add(source)
    publicIds.push(id)
    return {
      document: doc,
      id,
      relevance: r.relevance,
      source,
      ...(hit ? { houseNumber: res.houseNumber ?? null } : {}),
      ...(hit && r.unit ? { unit: r.unit } : {}),
      ...((hit || res?.accuracy === 'nearest') && res.location ? { location: res.location } : {}),
      ...(hit && res.postcode !== undefined ? { postcode: res.postcode } : {}),
      ...(res ? { confidence: res.confidence, accuracy: res.accuracy } : {}),
    }
  })
  results.push(...textResults)
  const body = formatResults(results, deps.attribution([...sources]), { bbox: false, ...(params.language ? { language: params.language } : {}) })
  if (request.debug)
    (body as ResultEnvelope & { debug?: DebugEntry[] }).debug = ranked.slice(0, publicIds.length).map((r, i) => debugEntry(r, publicIds[i]!, hypotheses[r.hypothesis ?? 0]))
  if (request.engine)
    Object.assign(body, { debug_searches: engine, debug_host: hostReport() })
  lap('format')

  return { body, timings, degraded: tier1Result.degraded || townsDegraded || degraded || unitsDegraded, ...(release ? { release } : {}) }
}

interface PostcodeSuggestState {
  units: PostcodeRecord[]
  degraded: boolean
  timings: SuggestOutcome['timings']
  lap: (stage: SuggestStage) => void
  remaining: () => number
}

/**
 * `types=postcode` (#156): postcodes as they are typed. The part of the
 * query that names an area is searched as a prefix among the postcode
 * documents of the countries in scope (`SW1A 2` finds `SW1A`, `750` finds
 * `75001` to `75020`), after any unit postcode the whole query is.
 */
async function suggestPostcodes(q: string, request: SuggestRequest, deps: SuggestDeps, config: SuggestConfig, state: PostcodeSuggestState): Promise<SuggestOutcome> {
  const { params } = request
  const scope = params.countries?.length ? params.countries : Object.keys(POSTCODE_PATTERNS)
  const byPrefix = new Map<string, string[]>()
  for (const country of scope) {
    const prefix = postcodeAreaPrefix(country, q)
    if (prefix) byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), country.toUpperCase()])
  }
  state.lap('parse')
  const searches: StreetHypothesis[] = [...byPrefix.entries()].map(([text, countries]) => ({
    text,
    prefix: !request.complete,
    countries,
    kinds: ['postcode'],
    limit: config.candidatesPerHypothesis,
    ...(params.proximity ? { proximity: params.proximity } : {}),
    ...(params.bbox ? { bbox: params.bbox } : {}),
  }))
  let hits: StreetHit[] = []
  let tier1Degraded = false
  if (searches.length) {
    const signal = AbortSignal.timeout(state.remaining())
    const res = await searchTier1(deps, searches, { signal, cutoffMs: state.remaining() })
    hits = res.hitLists.flat()
    tier1Degraded = res.degraded
  }
  state.lap('tier1')
  // An exact area first, then by text match, then the larger area, then nearer.
  const exact = new Set(byPrefix.keys())
  const seen = new Set<string>()
  const areas = hits
    .filter(h => h.document.kind === 'postcode' && (!params.bbox || inBbox(h, params.bbox)))
    .sort((a, b) => Number(exact.has(b.document.name)) - Number(exact.has(a.document.name))
      || b.textScore - a.textScore
      || b.document.importance - a.document.importance
      || (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0))
    .filter(h => !seen.has(h.document.id) && seen.add(h.document.id))
  state.lap('rank')
  const candidates: ResultCandidate[] = [
    ...state.units.map(u => postcodeCandidate(u)),
    ...areas.map(h => ({ document: h.document, id: encodeFeatureId({ kind: 'postcode', id: h.document.id }), source: h.document.source ?? 'mapshq', relevance: exact.has(h.document.name) ? 1 : Math.max(0, Math.min(1, h.textScore)) })),
  ].slice(0, params.limit)
  const body = formatResults(candidates, deps.attribution([...new Set(candidates.map(c => c.source))]), { bbox: false, ...(params.language ? { language: params.language } : {}) })
  state.lap('format')
  return { body, timings: state.timings, degraded: state.degraded || tier1Degraded, ...(deps.release ? { release: deps.release } : {}) }
}

/**
 * Why one result ranked where it did (the playground's inspector, #124): the
 * score parts `rank` used, the text match behind them, the house-number
 * resolution and the reading of the query that found it. Keyed by the
 * result's public id, `properties.id`. Only on a request allowed to see it
 * (app/Search/debug.ts).
 */
export interface DebugEntry extends ScoreParts {
  id: string
  relevance: number
  kind: StreetKind
  text: { score: number, typos: number, droppedTokens: number, fields: StreetField[] }
  distanceMeters?: number
  /** The document's importance before it is log-scaled into `importance`. */
  importanceRaw: number
  resolution?: { numberHit: Resolution['numberHit'], confidence: Resolution['confidence'], accuracy: Resolution['accuracy'], houseNumber?: string }
  hypothesis?: { index: number, reason: Hypothesis['reason'], country: string, source: Hypothesis['source'], houseNumber?: string, postcode?: string, unit?: string }
}

function debugEntry(r: RankedCandidate, id: string, hypothesis: Hypothesis | undefined): DebugEntry {
  const { hit, resolution: res } = r
  return {
    id,
    relevance: r.relevance,
    kind: hit.document.kind,
    ...r.parts!,
    text: { score: hit.textScore, typos: hit.typos, droppedTokens: hit.droppedTokens ?? 0, fields: hit.matchedFields ?? [] },
    ...(hit.distanceMeters !== undefined ? { distanceMeters: hit.distanceMeters } : {}),
    importanceRaw: hit.document.importance,
    ...(res
      ? { resolution: { numberHit: res.numberHit, confidence: res.confidence, accuracy: res.accuracy, ...(res.houseNumber ? { houseNumber: res.houseNumber } : {}) } }
      : {}),
    ...(hypothesis
      ? {
          hypothesis: {
            index: r.hypothesis ?? 0,
            reason: hypothesis.reason,
            country: hypothesis.country,
            source: hypothesis.source,
            ...(hypothesis.houseNumber ? { houseNumber: hypothesis.houseNumber.number + hypothesis.houseNumber.suffix } : {}),
            ...(hypothesis.postcode ? { postcode: hypothesis.postcode } : {}),
            ...(hypothesis.unit ? { unit: hypothesis.unit.value } : {}),
          },
        }
      : {}),
  }
}

/** `Server-Timing` header value from stage timings. */
export function serverTiming(timings: SuggestOutcome['timings']): string {
  return Object.entries(timings).map(([stage, ms]) => `${stage};dur=${(ms as number).toFixed(1)}`).join(', ')
}
