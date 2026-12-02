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
  /** Stable result id (#58); defaults to the document id plus the resolved house number. */
  id?: string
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

export interface ScoreParts {
  bucket: number
  tier: number
  number: number
  distance: number
  importance: number
  blend: number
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
  return hn ? `${c.hit.document.id}:${hn}` : c.hit.document.id
}

function score(c: RankCandidate, w: RankWeights, ctx: RankContext): ScoreParts {
  const bucket = Math.min(w.buckets - 1, Math.max(0, Math.floor(c.hit.textScore * w.buckets)))
  const isPlace = c.hit.document.kind !== 'street'
  const tier = bucket * 2 + (isPlace ? 0 : 1)
  const number = ctx.hasNumber && !isPlace ? NUMBER_SCORE[c.resolution?.numberHit ?? 'none'] : 0
  const d = c.hit.distanceMeters
  const distance = ctx.hasProximity && d !== undefined ? 1 / (1 + d / 1000 / w.distanceHalfKm) : 0
  const imp = Math.max(0, c.hit.document.importance)
  const importance = Math.min(1, Math.log1p(imp) / Math.log1p(w.importanceCeiling))
  const shares: Array<[number, number]> = [[w.importance, importance]]
  if (ctx.hasNumber) shares.push([w.number, number])
  if (ctx.hasProximity) shares.push([w.distance, distance])
  const total = shares.reduce((s, [wt]) => s + wt, 0)
  const blend = total > 0 ? shares.reduce((s, [wt, v]) => s + wt * v, 0) / total : 0
  return { bucket, tier, number, distance, importance, blend }
}

export function rank(candidates: readonly RankCandidate[], ctx: RankContext): RankedCandidate[] {
  const w = { ...DEFAULT_RANK_WEIGHTS, ...ctx.weights }
  const tiers = w.buckets * 2
  const best = new Map<string, RankedCandidate>()
  for (const c of candidates) {
    const parts = score(c, w, ctx)
    // The blend fills [0, 1) inside its tier, so tiers never overlap.
    const relevance = (parts.tier + Math.min(parts.blend, 0.999999)) / tiers
    const id = candidateId(c)
    const prev = best.get(id)
    if (!prev || relevance > prev.relevance)
      best.set(id, { ...c, id, relevance, ...(ctx.debug ? { parts } : {}) })
  }
  return [...best.values()]
    .sort((a, b) => b.relevance - a.relevance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, Math.max(0, ctx.limit))
}
