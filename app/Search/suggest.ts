/**
 * The suggest pipeline (#53): one typed query to ranked, formatted results.
 *
 *   tokenize (#47) → hypotheses (#48, at most two) → Tier 1 search (#46)
 *   → Tier 2 house-number probe (#49) → resolution (#50) → ranking (#51)
 *   → formatting (#52)
 *
 * Deadlines: the whole request has `deadlineMs`. Tier 1 gets what is left;
 * if it cannot answer in time the request is `unavailable` (503), because
 * there is nothing to show. Tier 2 only adds precision, so when it times
 * out or is down the results come back at street level instead.
 *
 * The function is engine-agnostic (any `StreetIndex`) and holds no state,
 * so `SuggestAction`, `/v1/search` and the tests all drive the same code.
 */

import type { GeoParams } from './params'
import type { Hypothesis } from './Query/hypotheses'
import type { RankCandidate, RankedCandidate, RankWeights, ScoreParts } from './rank'
import type { Resolution } from './resolveHouseNumber'
import type { StreetField, StreetHit, StreetHypothesis, StreetIndex, StreetKind } from './StreetIndex'
import type { RedirectLookup, StreetLookup, StreetRef } from './AddressStore'
import type { ResultCandidate } from './format'
import type { ResultEnvelope } from './types'
import { ApiError } from '../Support/ApiError'
import { encodeFeatureId } from './FeatureId'
import { formatResults } from './format'
import { resolveLocation } from './location'
import { buildHypotheses } from './Query/hypotheses'
import { parseLocationInput } from './Query/LocationInput'
import { tokenize } from './Query/tokenize'
import { rank } from './rank'
import { resolveHouseNumber } from './resolveHouseNumber'
import { toDegrees } from './tier2/codec'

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
  /** The Tier 2 store; absent or unavailable means street-level results. */
  store?: {
    lookupStreets: (ids: ReadonlyArray<StreetRef>) => Promise<StreetLookup>
    /** What an id the release no longer serves became (#58); `/v1/retrieve` only. */
    redirect?: (id: string) => Promise<RedirectLookup>
  } | null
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
  /** True when Tier 2 could not answer and house numbers were not resolved. */
  degraded: boolean
  /** Tier 2 release that answered, when it did. */
  release?: string
}

/** `types` to Tier 1 kinds: addresses and streets are both street documents. */
function kindsFor(types: GeoParams['types']): StreetKind[] | undefined {
  if (!types)
    return undefined
  const kinds = new Set<StreetKind>()
  for (const t of types) kinds.add(t === 'address' ? 'street' : t)
  return [...kinds]
}

function inBbox(hit: StreetHit, bbox: NonNullable<GeoParams['bbox']>): boolean {
  const [w, s, e, n] = bbox
  const { lat, lng } = hit.document.location
  if (lat < s || lat > n)
    return false
  return w <= e ? lng >= w && lng <= e : lng >= w || lng <= e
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

  // 1. Parse into at most two readings.
  const hypotheses = buildHypotheses(tokenize(q), {
    ...(params.countries ? { countries: params.countries } : {}),
    ...(params.proximity ? { proximity: params.proximity } : {}),
    ...(params.biasCountry ? { ipCountry: params.biasCountry } : {}),
    limit: config.candidatesPerHypothesis,
  })
  if (request.complete) {
    for (const h of hypotheses) h.search.prefix = false
  }
  lap('parse')
  if (!hypotheses.length)
    return empty()

  const kinds = kindsFor(params.types)
  const wantsAddress = !params.types || params.types.includes('address')
  const wantsStreet = !params.types || params.types.includes('street')
  const searches: StreetHypothesis[] = hypotheses.map(h => ({
    ...h.search,
    limit: config.candidatesPerHypothesis,
    ...(kinds ? { kinds } : {}),
    ...(params.proximity ? { proximity: params.proximity } : {}),
    ...(params.bbox ? { bbox: params.bbox } : {}),
  }))

  // 2. Tier 1, within what is left of the deadline.
  const remaining = (): number => Math.max(1, config.deadlineMs - (now() - start))
  const signal = AbortSignal.timeout(remaining())
  let hitLists: StreetHit[][]
  try {
    hitLists = await deps.index.search(searches, { signal, cutoffMs: remaining(), ...(request.debug ? { explain: true } : {}) })
  }
  catch (error) {
    if (signal.aborted || (error as Error)?.name === 'AbortError' || (error as Error)?.name === 'TimeoutError')
      throw new ApiError('unavailable', 'Search did not answer in time', { retryAfter: 1 })
    throw error
  }
  if (params.bbox)
    hitLists = hitLists.map(list => list.filter(hit => inBbox(hit, params.bbox!)))
  lap('tier1')

  // 3. Tier 2: probe the top streets of each reading that has a number (skip if addresses are excluded by `types`).
  const probes: StreetRef[] = []
  const probeKey = (id: string, hn: string): string => `${id}\u0000${hn}`
  const seen = new Set<string>()
  if (wantsAddress) {
    hypotheses.forEach((h, i) => {
      const hn = h.houseNumber ? h.houseNumber.number + h.houseNumber.suffix : undefined
      if (!hn)
        return
      for (const hit of (hitLists[i] ?? []).filter(x => x.document.kind === 'street').slice(0, config.probeStreets)) {
        const key = probeKey(hit.document.id, hn)
        if (seen.has(key))
          continue
        seen.add(key)
        probes.push({ id: hit.document.id, country: hit.document.country, houseNumber: hn })
      }
    })
  }
  const matches = new Map<string, NonNullable<StreetLookup & { status: 'ok' }>['streets'][number]>()
  let degraded = false
  let release: string | undefined = deps.release
  if (probes.length) {
    const lookup = deps.store ? await deps.store.lookupStreets(probes) : { status: 'unavailable' as const, reason: 'closed' as const }
    if (lookup.status === 'ok') {
      release = lookup.release || release
      lookup.streets.forEach((s, i) => matches.set(probeKey(s.id, probes[i]!.houseNumber!), s))
    }
    else {
      degraded = true
    }
  }
  lap('tier2')

  // 4. Resolve and rank everything together.
  const candidates: RankCandidate[] = []
  hypotheses.forEach((h, i) => {
    const hn = h.houseNumber ? h.houseNumber.number + h.houseNumber.suffix : undefined
    for (const hit of hitLists[i] ?? []) {
      let resolution: Resolution | undefined
      let matchedUnit: string | undefined
      if (wantsAddress && hn && hit.document.kind === 'street') {
        const found = matches.get(probeKey(hit.document.id, hn))
        resolution = resolveHouseNumber({
          match: found?.found ? found.match ?? null : null,
          houseNumber: hn,
          street: hit.document.location,
          maxInterpolationGapMeters: config.maxInterpolationGapMeters,
        })
        if (h.unit && resolution.numberHit !== 'none') {
          const unitVal = h.unit.value
          const units = resolution.entry?.units
          if (units?.length) {
            const needle = unitVal.toLowerCase()
            const matched = units.find(u => u.unit.toLowerCase() === needle)
            if (matched) {
              matchedUnit = matched.unit
              resolution = { ...resolution, location: { lat: toDegrees(matched.latE6), lng: toDegrees(matched.lngE6) } }
            }
            else {
              matchedUnit = unitVal
            }
          }
          else {
            matchedUnit = unitVal
          }
        }
      }
      const isAddress = Boolean(resolution && resolution.numberHit !== 'none')
      if (hit.document.kind === 'street') {
        if (isAddress && !wantsAddress)
          continue
        if (!isAddress && !wantsStreet)
          continue
      }
      candidates.push({ hit, hypothesis: i, ...(resolution ? { resolution } : {}), ...(matchedUnit ? { unit: matchedUnit } : {}) })
    }
  })
  const ranked = rank(candidates, {
    hasNumber: wantsAddress && hypotheses.some(h => !!h.houseNumber),
    hasProximity: !!params.proximity,
    limit: params.limit,
    ...(config.rank ? { weights: config.rank } : {}),
    ...(request.debug ? { debug: true } : {}),
  })
  lap('rank')

  // 5. Format with each result's own country profile.
  const sources = new Set<string>()
  const publicIds: string[] = []
  const results: ResultCandidate[] = ranked.map((r) => {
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
      ...(hit && res.location ? { location: res.location } : {}),
      ...(hit && res.postcode ? { postcode: res.postcode } : {}),
      ...(res ? { confidence: res.confidence, accuracy: res.accuracy } : {}),
    }
  })
  const body = formatResults(results, deps.attribution([...sources]), { bbox: false, ...(params.language ? { language: params.language } : {}) })
  if (request.debug)
    (body as ResultEnvelope & { debug?: DebugEntry[] }).debug = ranked.map((r, i) => debugEntry(r, publicIds[i]!, hypotheses[r.hypothesis ?? 0]))
  lap('format')

  return { body, timings, degraded, ...(release ? { release } : {}) }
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
