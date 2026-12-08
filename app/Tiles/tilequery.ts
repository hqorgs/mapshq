import type { QueryGeometry, TilequeryFeature, TilequeryOptions } from './FeatureQuery'
import type { TileReaderOptions } from './TileReader'
import { config } from '@stacksjs/config'
import { coordinate } from '../Search/params'
import { invalidParameter } from '../Support/ApiError'
import { QUERY_GEOMETRIES, queryTiles, tilesAround } from './FeatureQuery'
import { queryZoom, readTile, tileSource } from './TileReader'

/**
 * `GET /v1/tilequery/{lng},{lat}` (#168): the request's parameters, and the
 * query over the planet tiles around the point.
 */

/**
 * What tilequery answers from (licence row S43): the planet vector tiles,
 * built from OpenStreetMap in the OpenMapTiles schema. Every response and
 * `/v1/attribution` carry the credit.
 */
export const TILEQUERY_DATASET = {
  slug: 'planet-tiles',
  name: 'MapsHQ planet vector tiles (OpenMapTiles schema)',
  licenceRow: 'S43',
  licenseSpdx: 'ODbL-1.0',
  licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
  attribution: '© OpenMapTiles (openmaptiles.org), © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL',
  url: 'https://openmaptiles.org/schema/',
} as const

export interface TilequeryRequest extends TilequeryOptions {
  lng: number
  lat: number
}

type Getter = (name: string) => string | null | undefined

const LAYER_NAME = /^[\w-]{1,64}$/

/** Parse the `{lng},{lat}` path segment and the query string; refuses with `invalid_parameter`. */
export function parseTilequery(coordinates: string, get: Getter): TilequeryRequest {
  const parts = decodeURIComponent(coordinates).replace(/\.json$/i, '').split(',')
  if (parts.length !== 2)
    throw invalidParameter('coordinates', 'The path must end in /tilequery/{lng},{lat}')
  const lng = coordinate(parts[0]!.trim(), 'coordinates', 180, 'Longitude')
  const lat = coordinate(parts[1]!.trim(), 'coordinates', 90, 'Latitude')

  const query = config.mapshq.tiles.query
  const maxRadius = Number(query.maxRadius) || 1000
  const maxLimit = Number(query.maxLimit) || 50

  const radius = number(get('radius'), 'radius', 0, maxRadius, false) ?? 0
  const limit = number(get('limit'), 'limit', 1, maxLimit, true) ?? Math.min(Number(query.defaultLimit) || 5, maxLimit)

  const layers = list(get('layers'))
  if (layers) {
    const bad = layers.find(layer => !LAYER_NAME.test(layer))
    if (bad !== undefined)
      throw invalidParameter('layers', `${JSON.stringify(bad.slice(0, 64))} is not a layer name`)
  }

  const geometryList = list(get('geometry'))?.map(g => g.toLowerCase())
  if (geometryList) {
    const bad = geometryList.find(g => !QUERY_GEOMETRIES.includes(g as QueryGeometry))
    if (bad !== undefined)
      throw invalidParameter('geometry', `geometry must be one or more of ${QUERY_GEOMETRIES.join(', ')}, got ${JSON.stringify(bad.slice(0, 20))}`)
  }

  const dedupeRaw = get('dedupe')?.trim().toLowerCase()
  if (dedupeRaw && dedupeRaw !== 'true' && dedupeRaw !== 'false')
    throw invalidParameter('dedupe', 'dedupe must be true or false')

  return {
    lng,
    lat,
    radius,
    limit,
    dedupe: dedupeRaw !== 'false',
    ...(layers ? { layers } : {}),
    ...(geometryList ? { geometry: geometryList as QueryGeometry[] } : {}),
  }
}

function list(raw: string | null | undefined): string[] | undefined {
  if (raw === null || raw === undefined || raw.trim() === '')
    return undefined
  const items = [...new Set(raw.split(',').map(item => item.trim()).filter(Boolean))]
  return items.length > 0 ? items : undefined
}

function number(raw: string | null | undefined, param: string, min: number, max: number, integer: boolean): number | undefined {
  if (raw === null || raw === undefined || raw.trim() === '')
    return undefined
  const value = Number(raw.trim())
  if (!/^\d+(?:\.\d+)?$/.test(raw.trim()) || !Number.isFinite(value) || (integer && !Number.isInteger(value)))
    throw invalidParameter(param, `${param} must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}`)
  if (value < min || value > max)
    throw invalidParameter(param, `${param} must be from ${min} to ${max}`)
  return value
}

export interface TilequeryResult {
  type: 'FeatureCollection'
  features: TilequeryFeature[]
  /** The credit the data needs (S43), a GeoJSON foreign member. */
  attribution: string
}

/** Read every tile the radius reaches and return the features nearest first. */
export async function tilequery(request: TilequeryRequest, options: TileReaderOptions = {}): Promise<TilequeryResult & { zoom: number, template: string }> {
  const source = await tileSource(options)
  const zoom = queryZoom(source)
  const addresses = tilesAround(request.lng, request.lat, zoom, request.radius)
  const tiles = await Promise.all(addresses.map(async address => ({ address, tile: await readTile(source, address, options) })))
  return {
    type: 'FeatureCollection',
    features: queryTiles(request.lng, request.lat, tiles, request),
    attribution: TILEQUERY_DATASET.attribution,
    zoom,
    template: source.template,
  }
}
