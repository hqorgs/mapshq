/**
 * `GET /v1/retrieve/{id}` (#54, #58): the full result for an id a suggestion
 * showed. The id names the Tier 1 document and, for an address, the house
 * number; the number is resolved in Tier 2 as suggest resolved it, so the
 * feature retrieved is the one the suggestion showed.
 *
 * An id from an older release that this one no longer serves is looked up in
 * the release's redirects (#58). A merged feature answers as its successor,
 * with the successor's id in the body and in `X-MapsHQ-Current-Id`; an
 * address follows its street and keeps its number. A removed feature answers
 * 410 `gone`. An id no release ever issued answers 404. A unit postcode
 * (#156) is read from Tier 2 again.
 */

import type { FeatureRef } from './FeatureId'
import type { ResultCandidate } from './format'
import type { SuggestDeps } from './suggest'
import type { ResultEnvelope } from './types'
import { ApiError } from '../Support/ApiError'
import { decodeFeatureId, decodePointId, encodeFeatureId, FeatureIdError } from './FeatureId'
import { resolveLocation } from './location'
import { formatResults } from './format'
import { findUnitById, postcodeCandidate } from './postcodes'
import { profileFor } from './profiles'
import { resolveHouseNumber } from './resolveHouseNumber'
import { toDegrees } from './tier2/codec'
import { matchUnit } from './tier2/UnitCodec'

export interface RetrieveOutcome {
  body: ResultEnvelope
  /** True when Tier 2 could not answer and the house number was not resolved. */
  degraded: boolean
  release?: string
  /** The id the feature has now, when the requested one was redirected (#58). */
  currentId?: string
}

export async function retrieve(id: string, deps: SuggestDeps, options: { maxInterpolationGapMeters: number, language?: string }): Promise<RetrieveOutcome> {
  // A typed location's id is the point itself (#150): answer it again from the point.
  const point = decodePointId(id)
  if (point) {
    const body = await resolveLocation({ kind: 'coordinate', candidates: [point] }, { limit: 1, ...(options.language ? { language: options.language } : {}) }, deps)
    return { body, degraded: false, ...(deps.release ? { release: deps.release } : {}) }
  }

  let ref: FeatureRef
  try {
    ref = decodeFeatureId(id)
  }
  catch (error) {
    if (error instanceof FeatureIdError) throw new ApiError('not_found', `No feature has the id ${id}`)
    throw error
  }

  // A unit postcode (#156) lives in Tier 2, under the area document its id names.
  if (ref.kind === 'postcode' && ref.postcode) {
    const unit = await findUnitById(ref.id, ref.postcode, deps)
    if (!unit)
      throw new ApiError('not_found', `No feature has the id ${id} in the current release`)
    const candidate = postcodeCandidate(unit)
    const body = formatResults([candidate], deps.attribution([candidate.source]), { ...(options.language ? { language: options.language } : {}) })
    return { body, degraded: false, ...(deps.release ? { release: deps.release } : {}) }
  }

  let [doc] = await deps.index.get([ref.id])
  let redirected = false
  if (!doc) {
    const moved = deps.store?.redirect ? await deps.store.redirect(ref.id) : null
    if (moved?.status === 'ok' && moved.found) {
      if (moved.successor === null)
        throw new ApiError('gone', `The feature ${id} was removed from the data`)
      ;[doc] = await deps.index.get([moved.successor])
      // The table only names documents its release serves; a miss means the index and Tier 2 are out of step.
      if (!doc)
        throw new ApiError('unavailable', 'The search index and the address store are on different releases', { retryAfter: 1 })
      ref = { ...ref, id: moved.successor }
      redirected = true
    }
  }
  if (!doc || (ref.kind !== 'address' && doc.kind !== ref.kind) || (ref.kind === 'address' && doc.kind !== 'street'))
    throw new ApiError('not_found', `No feature has the id ${id} in the current release`)

  let candidate: ResultCandidate = { document: doc, id: encodeFeatureId({ kind: doc.kind, id: doc.id }), source: doc.source ?? 'mapshq', relevance: 1 }
  let degraded = false
  let release: string | undefined = deps.release
  if (ref.kind === 'address' && ref.number) {
    const lookup = deps.store
      ? await deps.store.lookupStreets([{ id: doc.id, country: doc.country, houseNumber: ref.number }])
      : { status: 'unavailable' as const, reason: 'closed' as const }
    const found = lookup.status === 'ok' ? lookup.streets[0] : undefined
    if (lookup.status === 'ok') release = lookup.release || release
    else degraded = true
    const docProfile = profileFor(doc.country)
    const res = resolveHouseNumber({ match: found?.found ? found.match ?? null : null, houseNumber: ref.number, hasUnit: !!ref.unit, hyphenedFlats: docProfile?.unitStyle === 'flat', street: doc.location, geometry: found?.geometry, streetBbox: doc.bbox, maxInterpolationGapMeters: options.maxInterpolationGapMeters, maxNeighbourGapMeters: docProfile?.maxInterpolationGapMeters })
    if (lookup.status === 'ok' && res.numberHit === 'none') {
      // The street merged into one without this number: the address is gone, not unknown.
      if (redirected) throw new ApiError('gone', `The address ${id} is not in the current data`)
      throw new ApiError('not_found', `No address ${ref.number} on this street in the current release`)
    }
    const matchedUnit = ref.unit && res.entry?.units?.length
      ? matchUnit(res.entry.units, ref.unit).exact
      : undefined
    const location = matchedUnit
      ? { lat: toDegrees(matchedUnit.latE6), lng: toDegrees(matchedUnit.lngE6) }
      : res.location
    // An id from before two-part numbers were read (#241) names the street number as a unit.
    const unit = res.entry?.registry !== undefined && ref.unit === `${res.entry.number}${res.entry.suffix}` ? undefined : ref.unit ?? res.unit?.unit
    candidate = {
      ...candidate,
      id: encodeFeatureId(ref),
      source: res.sources[0] ?? candidate.source,
      houseNumber: res.houseNumber ?? ref.number,
      ...(unit ? { unit: matchedUnit?.unit ?? unit } : {}),
      ...(location ? { location } : {}),
      ...(res.postcode !== undefined ? { postcode: res.postcode } : {}),
      confidence: res.confidence,
      accuracy: res.accuracy,
    }
  }
  const body = formatResults([candidate], deps.attribution([candidate.source]), { ...(options.language ? { language: options.language } : {}) })
  return { body, degraded, ...(release ? { release } : {}), ...(redirected && candidate.id ? { currentId: candidate.id } : {}) }
}
