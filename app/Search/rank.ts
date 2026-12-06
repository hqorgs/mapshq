/**
 * Final ranking (#51): street and place hits from every hypothesis, with
 * their house-number resolution (#50), into one ordered list.
 *
 * Order, most significant first:
 * 1. Text-match bucket (the engine's `textScore` cut into `buckets` bands),
 *    the same primary key the engines sort on (`compareHits`). Within one
 *    bucket a street sits above a place, so a place outranks a street only
 *    on a strictly stronger text bucket.
 * 2. Inside that tier, a weighted blend of the house-number hit (exact over
 *    interpolated over none), closeness to the proximity point, and
 *    importance. Weights come from `config.mapshq.rank`.
 * 3. The candidate id, so equal scores always come out in the same order.
 *
 * `relevance` encodes the tier and the blend in one number in 0..1, so it is
 * non-increasing down the list by construction. Duplicates sharing a result
 * id (the same street reached by two hypotheses) collapse to the best one,
 * and the list is cut to `limit` only after ranking.
 */

import type { Resolution } from './resolveHouseNumber'
import type { StreetHit } from './StreetIndex'

export interface RankWeights {
  /** Weight of the house-number hit inside a tier. */
  number: number
  /** Weight of closeness to the proximity point. */
  distance: number
  /** Weight of importance. */
  importance: number
  /** Distance at which closeness has fallen to one half, in kilometres. */
  distanceHalfKm: number
  /** Importance at which its share reaches 1 (log-scaled below that). */
  importanceCeiling: number
  /** Text-match bands; must match the engine contract (`compareHits`). */
  buckets: number
}

/** The documented default set (`config.mapshq.rank`). */
export const DEFAULT_RANK_WEIGHTS: RankWeights = {
  number: 0.5,
  distance: 0.3,
  importance: 0.2,
  distanceHalfKm: 25,
  importanceCeiling: 1_000_000,
  buckets: 6,
}

export interface RankCandidate {
  hit: StreetHit
  /** House-number resolution for this street, when a number was typed. */
  resolution?: Resolution
  /** Secondary unit parsed from the query or matched in Tier 2. */
  unit?: string
  /** Stable result id (#58); defaults to the document id plus the resolved house number. */
  id?: string
  /** Which of the query's readings found this hit (index into the hypotheses), for the inspector. */
  hypothesis?: number
}

export interface RankContext {
  weights?: Partial<RankWeights>
  /** Whether the query carried a house number (otherwise the number share is left out). */
  hasNumber: boolean
  /** Whether a proximity point was given (otherwise the distance share is left out). */
  hasProximity: boolean
  limit: number
  /** Attach score parts (the playground, #124; the caller only sets this for secret keys). */
  debug?: boolean
}

/** A share of the blend inside a tier. */
export type SharePart = 'number' | 'distance' | 'importance'

export interface ScoreParts {
  bucket: number
  tier: number
  number: number
  distance: number
  importance: number
  blend: number
  /**
   * The weights that went into `blend`: a share is left out when the query has
   * no house number or no proximity point, so `blend` is
   * `sum(weight * part) / sum(weight)` over exactly these.
   */
  shares: Array<{ part: SharePart, weight: number }>
}

export interface RankedCandidate extends RankCandidate {
  id: string
  relevance: number
  parts?: ScoreParts
}

const NUMBER_SCORE = { exact: 1, interpolated: 0.6, none: 0 } as const

function candidateId(c: RankCandidate): string {
  if (c.id)
    return c.id
  const hn = c.resolution?.numberHit !== 'none' ? c.resolution?.houseNumber : undefined
  if (!hn)
    return c.hit.document.id
  return c.unit ? `${c.hit.document.id}:${hn}:${c.unit}` : `${c.hit.document.id}:${hn}`
}

/** The weights that went into a blend, for the inspector: only the parts the query had. */
function blendShares(w: RankWeights, hasNumber: boolean, hasProximity: boolean): ScoreParts['shares'] {
  const shares: ScoreParts['shares'] = [{ part: 'importance', weight: w.importance }]
  if (hasNumber)
    shares.push({ part: 'number', weight: w.number })
  if (hasProximity)
    shares.push({ part: 'distance', weight: w.distance })
  return shares
}

export function rank(candidates: readonly RankCandidate[], ctx: RankContext): RankedCandidate[] {
  const limit = Math.max(0, ctx.limit)
  if (candidates.length === 0 || limit === 0)
    return []

  const w = ctx.weights ? { ...DEFAULT_RANK_WEIGHTS, ...ctx.weights } : DEFAULT_RANK_WEIGHTS
  const tiers = w.buckets * 2
  const logCeiling = Math.log1p(w.importanceCeiling)
  const { hasNumber, hasProximity, debug } = ctx
  const totalWeight = w.importance + (hasNumber ? w.number : 0) + (hasProximity ? w.distance : 0)
  const best = new Map<string, RankedCandidate>()

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!
    const bucket = Math.min(w.buckets - 1, Math.max(0, Math.floor(c.hit.textScore * w.buckets)))
    const isPlace = c.hit.document.kind !== 'street'
    const tier = bucket * 2 + (isPlace ? 0 : 1)
    const number = hasNumber && !isPlace ? NUMBER_SCORE[c.resolution?.numberHit ?? 'none'] : 0
    const d = c.hit.distanceMeters
    const distance = hasProximity && d !== undefined ? 1 / (1 + d / 1000 / w.distanceHalfKm) : 0
    const imp = Math.max(0, c.hit.document.importance)
    const importance = Math.min(1, Math.log1p(imp) / logCeiling)
    const weighted = w.importance * importance + (hasNumber ? w.number * number : 0) + (hasProximity ? w.distance * distance : 0)
    const blend = totalWeight > 0 ? weighted / totalWeight : 0
    // The blend fills [0, 1) inside its tier, so tiers never overlap.
    const relevance = (tier + Math.min(blend, 0.999999)) / tiers
    const id = candidateId(c)
    const prev = best.get(id)
    if (!prev || relevance > prev.relevance) {
      best.set(
        id,
        debug
          ? { ...c, id, relevance, parts: { bucket, tier, number, distance, importance, blend, shares: blendShares(w, hasNumber, hasProximity) } }
          : { ...c, id, relevance },
      )
    }
  }
  const out = [...best.values()]
  out.sort((a, b) => b.relevance - a.relevance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return out.length > limit ? out.slice(0, limit) : out
}
