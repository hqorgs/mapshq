/**
 * `GET /v1/retrieve/{id}` (#54, #58): the full result for an id a suggestion
 * showed. The id names the Tier 1 document and, for an address, the house
 * number; the number is resolved in Tier 2 as suggest resolved it, so the
 * feature retrieved is the one the suggestion showed.
 */

import type { ResultCandidate } from './format'
import type { SuggestDeps } from './suggest'
import type { ResultEnvelope } from './types'
import { ApiError } from '../Support/ApiError'
import { decodeFeatureId, decodePointId, encodeFeatureId, FeatureIdError } from './FeatureId'
import { resolveLocation } from './location'
import { formatResults } from './format'
import { resolveHouseNumber } from './resolveHouseNumber'

export interface RetrieveOutcome {
  body: ResultEnvelope
  /** True when Tier 2 could not answer and the house number was not resolved. */
  degraded: boolean
  release?: string
}

export async function retrieve(id: string, deps: SuggestDeps, options: { maxInterpolationGapMeters: number }): Promise<RetrieveOutcome> {
  // A typed location's id is the point itself (#150): answer it again from the point.
  const point = decodePointId(id)
  if (point) {
    const body = await resolveLocation({ kind: 'coordinate', candidates: [point] }, { limit: 1 }, deps)
    return { body, degraded: false }
  }

  let ref
  try {
    ref = decodeFeatureId(id)
  }
  catch (error) {
    if (error instanceof FeatureIdError) throw new ApiError('not_found', `No feature has the id ${id}`)
    throw error
  }
  const [doc] = await deps.index.get([ref.id])
  if (!doc || (ref.kind !== 'address' && doc.kind !== ref.kind) || (ref.kind === 'address' && doc.kind !== 'street'))
    throw new ApiError('not_found', `No feature has the id ${id} in the current release`)

  let candidate: ResultCandidate = { document: doc, id: encodeFeatureId({ kind: doc.kind, id: doc.id }), source: doc.source ?? 'mapshq', relevance: 1 }
  let degraded = false
  let release: string | undefined
  if (ref.kind === 'address' && ref.number) {
    const lookup = deps.store
      ? await deps.store.lookupStreets([{ id: doc.id, country: doc.country, houseNumber: ref.number }])
      : { status: 'unavailable' as const, reason: 'closed' as const }
    const found = lookup.status === 'ok' ? lookup.streets[0] : undefined
    if (lookup.status === 'ok') release = lookup.release
    else degraded = true
    const res = resolveHouseNumber({ match: found?.found ? found.match ?? null : null, houseNumber: ref.number, street: doc.location, maxInterpolationGapMeters: options.maxInterpolationGapMeters })
    if (lookup.status === 'ok' && res.numberHit === 'none')
      throw new ApiError('not_found', `No address ${ref.number} on this street in the current release`)
    candidate = {
      ...candidate,
      id: encodeFeatureId(ref),
      source: res.sources[0] ?? candidate.source,
      houseNumber: res.houseNumber ?? ref.number,
      ...(res.location ? { location: res.location } : {}),
      ...(res.postcode ? { postcode: res.postcode } : {}),
      confidence: res.confidence,
      accuracy: res.accuracy,
    }
  }
  const body = formatResults([candidate], deps.attribution([candidate.source]))
  return { body, degraded, ...(release ? { release } : {}) }
}
