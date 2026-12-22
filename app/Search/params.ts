/**
 * Shared `/v1` request parameters (#57, ADR 0004): parsed and validated in
 * one place for suggest, search and reverse. Each refusal is an
 * `invalid_parameter` error naming the parameter (#63).
 *
 * - `proximity=lat,lng`, or the Gazetteer pair `lat` + `lng` (same value).
 *   `proximity=ip` biases towards the city the caller's address is in
 *   (#157), when the IP database places it in one; otherwise the request
 *   has no proximity point, as if the parameter were absent.
 * - `bbox=west,south,east,north`, a filter on `location`.
 * - `countries`: ISO 3166-1 alpha-2 codes in any case, returned upper case,
 *   at most `maxCountries`, each a covered country.
 * - `language`: a BCP 47 tag, for the display name in bilingual regions.
 * - `types`: a subset of
 *   `address,street,place,district,region,country,postcode`, plus `poi`
 *   where the active release serves points of interest (#145, `options.poi`).
 *   `place` is a town or city; the divisions above it (#29) are their own types.
 * - `limit`: 1 to `maxLimit`, default `defaultLimit`.
 * - With neither `countries` nor a proximity point, `CF-IPCountry` gives a
 *   soft bias (`biasCountry`, never a filter), and only when the request
 *   carries the origin-verification header, so a client cannot fake it.
 */

import type { LatLng } from './StreetIndex'
import { invalidParameter } from '../Support/ApiError'
import { categoryById } from './Query/CategoryDetector'

export const RESULT_TYPES = ['address', 'street', 'place', 'district', 'region', 'country', 'postcode', 'poi'] as const
export type ResultType = typeof RESULT_TYPES[number]

export interface GeoParams {
  proximity?: LatLng
  bbox?: [west: number, south: number, east: number, north: number]
  countries?: string[]
  /** The caller's country from `CF-IPCountry`, for ranking only. */
  biasCountry?: string
  language?: string
  types?: ResultType[]
  /** Public POI categories to filter by (`categories=coffee,pharmacy`, #151). */
  categories?: string[]
  limit: number
}

export interface ParamOptions {
  /** Countries the index covers (upper case). */
  covered: readonly string[]
  maxCountries: number
  maxLimit: number
  defaultLimit: number
  /** True when the request passed the origin-verification check (#93); only then is `CF-IPCountry` trusted. */
  originVerified?: boolean
  /** The request's `CF-IPCountry` header. */
  ipCountry?: string | null
  /** For `proximity=ip`: the caller's city point, or null when it cannot be placed. Without it `proximity=ip` is refused. */
  callerPoint?: () => LatLng | null
  /** Points of interest are served (#145, `config.mapshq.poi.enabled`): only then is `types=poi` accepted. */
  poi?: boolean
}

type Getter = (name: string) => string | null | undefined

/** A strict decimal number: no hex, no exponent, no blanks. */
/** Most public categories one request may filter on. */
const MAX_CATEGORIES = 10

const DECIMAL = /^-?\d{1,3}(?:\.\d{1,12})?$/
/** BCP 47, as far as a display-name choice needs: language, then subtags. */
const BCP47 = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i

function present(get: Getter, name: string): string | undefined {
  const v = get(name)
  return v === null || v === undefined || v.trim() === '' ? undefined : v.trim()
}

/** A decimal coordinate within ±`max`, refused as `param` otherwise. */
export function coordinate(raw: string, param: string, max: number, axis: string): number {
  if (!DECIMAL.test(raw))
    throw invalidParameter(param, `${axis} must be a decimal number`)
  const n = Number(raw)
  if (n < -max || n > max)
    throw invalidParameter(param, `${axis} must be between -${max} and ${max}`)
  return n
}

/** The optional `language`, a BCP 47 tag as sent; refused when it is not one. */
export function parseLanguage(get: Getter): string | undefined {
  const language = present(get, 'language')
  if (language && !BCP47.test(language))
    throw invalidParameter('language', 'language must be a BCP 47 tag')
  return language
}

/** A required point, `lat` and `lng` (reverse geocoding, timezone and boundary lookups). */
export function parsePoint(get: Getter): LatLng {
  const lat = present(get, 'lat')
  const lng = present(get, 'lng')
  if (lat === undefined)
    throw invalidParameter('lat', 'lat is required')
  if (lng === undefined)
    throw invalidParameter('lng', 'lng is required')
  return { lat: coordinate(lat, 'lat', 90, 'Latitude'), lng: coordinate(lng, 'lng', 180, 'Longitude') }
}

function parseProximity(get: Getter, callerPoint?: () => LatLng | null): LatLng | undefined {
  const joined = present(get, 'proximity')
  const lat = present(get, 'lat')
  const lng = present(get, 'lng')
  if (joined) {
    if (lat || lng)
      throw invalidParameter('proximity', 'Send either proximity or lat and lng, not both')
    if (joined.toLowerCase() === 'ip') {
      if (!callerPoint)
        throw invalidParameter('proximity', 'proximity=ip is not available on this endpoint')
      return callerPoint() ?? undefined
    }
    const parts = joined.split(',')
    if (parts.length !== 2)
      throw invalidParameter('proximity', 'proximity must be lat,lng')
    return { lat: coordinate(parts[0]!.trim(), 'proximity', 90, 'Latitude'), lng: coordinate(parts[1]!.trim(), 'proximity', 180, 'Longitude') }
  }
  if (!lat && !lng)
    return undefined
  if (!lat || !lng)
    throw invalidParameter(lat ? 'lng' : 'lat', 'lat and lng must be sent together')
  return { lat: coordinate(lat, 'lat', 90, 'Latitude'), lng: coordinate(lng, 'lng', 180, 'Longitude') }
}

function parseBbox(get: Getter): GeoParams['bbox'] {
  const raw = present(get, 'bbox')
  if (!raw)
    return undefined
  const parts = raw.split(',').map(s => s.trim())
  if (parts.length !== 4)
    throw invalidParameter('bbox', 'bbox must be west,south,east,north')
  const [w, s, e, n] = [coordinate(parts[0]!, 'bbox', 180, 'West'), coordinate(parts[1]!, 'bbox', 90, 'South'), coordinate(parts[2]!, 'bbox', 180, 'East'), coordinate(parts[3]!, 'bbox', 90, 'North')]
  if (s >= n)
    throw invalidParameter('bbox', 'bbox south must be below north')
  if (w === e)
    throw invalidParameter('bbox', 'bbox west and east must differ')
  // west > east is a box across the antimeridian, which is allowed.
  return [w, s, e, n]
}

/** `countries`: comma-separated ISO 3166-1 alpha-2 codes, upper-cased, capped and limited to covered countries. */
export function parseCountries(get: Getter, options: Pick<ParamOptions, 'covered' | 'maxCountries'>): string[] | undefined {
  const raw = present(get, 'countries')
  if (!raw)
    return undefined
  const codes = [...new Set(raw.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))]
  if (codes.length > options.maxCountries)
    throw invalidParameter('countries', `At most ${options.maxCountries} countries`)
  for (const code of codes) {
    if (!/^[A-Z]{2}$/.test(code))
      throw invalidParameter('countries', `${code} is not an ISO 3166-1 alpha-2 code`)
    if (!options.covered.includes(code))
      throw invalidParameter('countries', `${code} is not covered; GET /v1/attribution lists the covered countries and their sources`)
  }
  return codes
}

function parseTypes(get: Getter, poi: boolean): ResultType[] | undefined {
  const raw = present(get, 'types')
  if (!raw)
    return undefined
  const types = [...new Set(raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean))]
  const allowed: readonly string[] = poi ? RESULT_TYPES : RESULT_TYPES.filter(t => t !== 'poi')
  for (const t of types) {
    if (!allowed.includes(t))
      throw invalidParameter('types', `types must be a subset of ${allowed.join(',')}`)
  }
  return types as ResultType[]
}

/**
 * `categories=coffee,pharmacy` (#151): public categories from
 * `GET /v1/categories`. They narrow points of interest, so they need the
 * release to serve them and imply `types=poi`; any other type alongside is
 * refused rather than silently dropped.
 */
function parseCategories(get: Getter, poi: boolean, types: ResultType[] | undefined): string[] | undefined {
  const raw = present(get, 'categories')
  if (!raw)
    return undefined
  if (!poi)
    throw invalidParameter('categories', 'Points of interest are not served, so categories cannot be filtered on')
  const list = [...new Set(raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean))]
  if (!list.length)
    throw invalidParameter('categories', 'categories must name at least one category')
  if (list.length > MAX_CATEGORIES)
    throw invalidParameter('categories', `At most ${MAX_CATEGORIES} categories`)
  for (const c of list) {
    if (!categoryById(c))
      throw invalidParameter('categories', `Unknown category: ${c.slice(0, 40)} (GET /v1/categories lists them)`)
  }
  if (types && types.some(t => t !== 'poi'))
    throw invalidParameter('categories', 'categories narrow points of interest only: send types=poi or leave types out')
  return list
}

function parseLimit(get: Getter, options: ParamOptions): number {
  const raw = present(get, 'limit')
  if (!raw)
    return options.defaultLimit
  if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > options.maxLimit)
    throw invalidParameter('limit', `limit must be an integer from 1 to ${options.maxLimit}`)
  return Number(raw)
}

export function parseGeoParams(get: Getter, options: ParamOptions): GeoParams {
  const proximity = parseProximity(get, options.callerPoint)
  const bbox = parseBbox(get)
  const countries = parseCountries(get, options)
  const language = parseLanguage(get)
  const parsedTypes = parseTypes(get, options.poi === true)
  const categories = parseCategories(get, options.poi === true, parsedTypes)
  const types: ResultType[] | undefined = categories ? ['poi'] : parsedTypes
  const limit = parseLimit(get, options)

  const params: GeoParams = { limit }
  if (proximity) params.proximity = proximity
  if (bbox) params.bbox = bbox
  if (countries) params.countries = countries
  if (language) params.language = language.toLowerCase()
  if (types) params.types = types
  if (categories) params.categories = categories
  const ip = options.ipCountry?.trim().toUpperCase()
  if (!countries && !proximity && options.originVerified && ip && options.covered.includes(ip))
    params.biasCountry = ip
  return params
}
