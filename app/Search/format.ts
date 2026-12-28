/**
 * Result formatter (#52): ranked candidates to ts-maps `GeocodingResult`
 * objects, so ts-maps' `GazetteerGeocoder`, `GeocoderControl`,
 * `SearchControl` and generic address verifier work against MapsHQ with no
 * new client code.
 *
 * Property keys follow what ts-maps reads (`housenumber` and
 * `house_number`, `street` and `road`, `unit`, `postcode`, `city`, `state`,
 * `country_code`, `name`, `type`) plus MapsHQ's `id`, `confidence`,
 * `accuracy` and `source` (ADR 0004), and `category` and `categories` for a point of
 * interest (#145, #151). `osm_type` and `osm_id` are omitted on
 * purpose: MapsHQ results are not OpenStreetMap objects.
 */

import type { CountryProfile } from './CountryProfile'
import type { LatLng, StreetDocument } from './StreetIndex'
import type { MapsHqResult, ResultAccuracy, ResultConfidence, ResultEnvelope, ResultPlaceType } from './types'
import { formatPostcode, isPostcode } from '../Data/PostcodePatterns'
import { formatAddress, writtenNumber } from './CountryProfile'
import { foldText } from './normalize'
import { profileFor } from './profiles'

/** A ranked candidate as the reranker (#51) hands it over. */
export interface ResultCandidate {
  document: StreetDocument
  /** Stable result id (#58), when assigned. */
  id?: string
  /** House number as stored in Tier 2 (`12`, `12a`, `221B`, `12 bis`), when one was resolved. */
  houseNumber?: string | null
  unit?: string | null
  /** Full postcode at the house number (Tier 2), when finer than the street's; null when it is not known and the street's may be wrong (#251). */
  postcode?: string | null
  /** The address point, when finer than the street location. */
  location?: LatLng
  bbox?: [number, number, number, number]
  /** Defaults to `street` for a street without a number. */
  confidence?: ResultConfidence
  /** Defaults to `rooftop` for a house number and `centroid` otherwise. */
  accuracy?: ResultAccuracy
  /** Source slug of the data behind the result (ADR 0003), such as `us-nad` or `overture-de`. */
  source: string
  /** 0 to 1. */
  relevance: number
  /** For place documents: what kind of place. Defaults to `place`, or `postcode` for postcode documents. */
  placeType?: Exclude<ResultPlaceType, 'address'>
  /** Display names in other languages, keyed by language code (`nl`, `fr`), for bilingual regions. */
  names?: Record<string, { street?: string, locality?: string }>
}

export interface FormatOptions {
  /** BCP 47 language of the request; picks the display name where the profile has alternates. */
  language?: string
  /** `/v1/suggest` omits `bbox` (ADR 0004). Default true. */
  bbox?: boolean
}

function validCenter(point: LatLng | undefined): point is LatLng {
  return !!point && Number.isFinite(point.lat) && Number.isFinite(point.lng)
    && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180
}

/** The alternate display names for the request language, when the profile speaks it. */
function namesFor(candidate: ResultCandidate, profile: CountryProfile, language?: string): { street?: string, locality?: string } {
  const table = candidate.names ?? candidate.document.display?.names
  if (!language || !table)
    return {}
  const primary = foldText(language).split(' ')[0] ?? ''
  if (!profile.languages.includes(primary as never))
    return {}
  return table[primary] ?? {}
}

/**
 * One ranked candidate as a ts-maps `GeocodingResult`, or `null` when it has
 * no displayable text or no valid center: such a result is never emitted.
 */
export function toGeocodingResult(candidate: ResultCandidate, profile: CountryProfile, options: FormatOptions = {}): MapsHqResult | null {
  const doc = candidate.document
  const names = namesFor(candidate, profile, options.language)
  const center = candidate.location ?? doc.location
  if (!validCenter(center))
    return null

  const isPoi = doc.kind === 'poi'
  // A division (#29) is not a city: a form filled from `Bavaria` gets a state, and none from `Germany`.
  const isDivision = doc.kind === 'district' || doc.kind === 'region' || doc.kind === 'country'
  const ownName = names.locality ?? doc.display?.locality ?? doc.name
  // A point of interest's address is its own (#145): number and street as the source gave them.
  const houseNumber = writtenNumber(doc.kind === 'street' && candidate.houseNumber ? candidate.houseNumber.trim() : isPoi ? (doc.display?.number ?? '') : '', profile)
  const street = doc.kind === 'street' ? (names.street ?? doc.display?.street ?? doc.name) : isPoi ? (doc.display?.street ?? '') : ''
  const city = isDivision ? '' : names.locality ?? doc.display?.locality ?? doc.locality[0] ?? ''
  const state = doc.kind === 'region' ? ownName : doc.display?.region ?? doc.region?.[0] ?? ''
  // Only a place that shares its name and state with another has one (#377), or a street/POI whose country formats a sub-locality such as a Philippine barangay (#406).
  const addressDistrict = (doc.kind === 'street' || isPoi) && profile.template.includes('{district}') && doc.display?.district && foldText(doc.display.district) !== foldText(city)
    ? doc.display.district
    : undefined
  const district = doc.kind === 'place' ? doc.display?.district : addressDistrict
  const streetPostcode = doc.display?.postcode ?? (doc.postcodes?.length === 1 ? doc.postcodes[0] : undefined)
  const rawPostcode = candidate.postcode === undefined ? streetPostcode : candidate.postcode
  const postcode = rawPostcode ? (isPostcode(profile.code, rawPostcode) ? formatPostcode(profile.code, rawPostcode) : rawPostcode.trim()) : ''
  const unit = candidate.unit?.trim() || null

  let placeType: ResultPlaceType
  let text: string
  let name: string | null
  let type: string
  if (doc.kind === 'street') {
    placeType = 'address'
    type = houseNumber ? 'house' : 'street'
    name = null
    text = formatAddress({ number: houseNumber, street, unit, district, postcode, city, state }, profile)
  }
  else if (isPoi) {
    placeType = 'poi'
    type = doc.category ?? 'poi'
    name = doc.display?.name ?? doc.name
    // With no street, locality or postcode, the region still says where it is.
    const address = street || city || postcode ? formatAddress({ number: houseNumber, street, district, postcode, city, state }, profile) : state
    text = [name, address].filter(Boolean).join(', ')
  }
  else if (doc.kind === 'postcode') {
    placeType = candidate.placeType ?? 'postcode'
    type = 'postcode'
    name = postcode || doc.name
    text = formatAddress({ postcode: postcode || doc.name, city, state }, profile)
  }
  else {
    placeType = candidate.placeType ?? doc.kind
    type = placeType === 'place' ? 'city' : placeType
    name = ownName
    text = [name, district, placeType === 'region' || placeType === 'country' ? '' : state].filter(Boolean).join(', ')
  }
  if (!text.trim())
    return null

  const confidence: ResultConfidence = candidate.confidence ?? (houseNumber ? 'rooftop' : 'street')
  // A point of interest's point is where the source puts the place, not a resolved address point.
  const accuracy: ResultAccuracy = candidate.accuracy ?? (houseNumber && !isPoi ? 'rooftop' : 'centroid')

  const result: MapsHqResult = {
    text,
    center: { lat: center.lat, lng: center.lng },
    placeType,
    relevance: Math.max(0, Math.min(1, candidate.relevance)),
    properties: {
      ...(candidate.id ? { id: candidate.id } : {}),
      name,
      type,
      house_number: houseNumber || null,
      housenumber: houseNumber || null,
      street: street || null,
      road: street || null,
      unit,
      postcode: postcode || null,
      city: city || null,
      ...(district ? { district } : {}),
      state: state || null,
      country_code: doc.country.toLowerCase(),
      // Confidence is how precisely an address or street was resolved (ADR 0004);
      // a place has no such grade, so it is left out rather than reported as `street`.
      ...(doc.kind === 'street' ? { confidence } : {}),
      accuracy,
      source: candidate.source,
      ...(isPoi && doc.category ? { category: doc.category } : {}),
      ...(isPoi && doc.categories?.length ? { categories: doc.categories } : {}),
    },
  }
  if (candidate.id)
    result.id = candidate.id
  const bbox = candidate.bbox ?? doc.bbox
  if (bbox && options.bbox !== false)
    result.bbox = bbox
  return result
}

/**
 * The `/v1/search` and `/v1/suggest` body: formatted results in rank order,
 * each read with its own country's profile, and the attribution text (#44).
 */
export function formatResults(candidates: readonly ResultCandidate[], attribution: string, options: FormatOptions = {}): ResultEnvelope {
  const results: MapsHqResult[] = []
  for (const candidate of candidates) {
    const profile = profileFor(candidate.document.country)
    if (!profile)
      continue
    const result = toGeocodingResult(candidate, profile, options)
    if (result)
      results.push(result)
  }
  return { results, attribution }
}
