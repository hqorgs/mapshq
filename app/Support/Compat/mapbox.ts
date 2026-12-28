/**
 * Pure request and response mappers for Mapbox Search Box API v1 compatibility (#190).
 *
 * Maps Mapbox Search Box `suggest`, `retrieve/{id}`, `forward`, and `reverse`
 * parameters onto native MapsHQ `/v1` search parameters and converts responses
 * back to the Mapbox Search Box JSON schema with `mapbox_id` backed by MapsHQ
 * stable IDs (`mhq:...`).
 */

import { countryName } from '../countryName'

export interface CompatEntry {
  parameter: string
  status: 'supported' | 'approximated' | 'unsupported'
  notes: string
}

/** Published compatibility table checked against contract tests (#190). */
export const MAPBOX_COMPAT_TABLE: readonly CompatEntry[] = [
  { parameter: 'q', status: 'supported', notes: 'Mapped directly to MapsHQ `q`' },
  { parameter: 'access_token', status: 'supported', notes: 'Mapped to MapsHQ API key' },
  { parameter: 'session_token', status: 'supported', notes: 'Mapped to MapsHQ billing session token (suggest + retrieve = 1 session)' },
  { parameter: 'proximity', status: 'supported', notes: 'Mapbox `lng,lat` converted to MapsHQ `lat,lng` (ip falls back to server IP bias)' },
  { parameter: 'bbox', status: 'supported', notes: 'Mapped directly (`west,south,east,north`)' },
  { parameter: 'country', status: 'supported', notes: 'Mapped to MapsHQ `countries`' },
  { parameter: 'language', status: 'supported', notes: 'Mapped directly to MapsHQ `language`' },
  { parameter: 'limit', status: 'supported', notes: 'Mapped directly to MapsHQ `limit` (1–10)' },
  { parameter: 'types', status: 'approximated', notes: 'Mapbox types (`address,street,place,district,region,country,postcode,poi`) mapped to MapsHQ result types' },
  { parameter: 'poi_category', status: 'supported', notes: 'Mapped to MapsHQ `categories`' },
  { parameter: 'eta_type / navigation_profile', status: 'unsupported', notes: 'Ignored; ETA fields are omitted rather than fabricated' },
  { parameter: 'origin', status: 'unsupported', notes: 'Ignored; distance is computed from proximity when supplied' },
]

const MAPBOX_TYPE_MAP: Record<string, string> = {
  address: 'address',
  street: 'street',
  postcode: 'postcode',
  place: 'place',
  locality: 'place',
  neighborhood: 'place',
  district: 'district',
  region: 'region',
  country: 'country',
  poi: 'poi',
}

/** Translate Mapbox Search Box query params into MapsHQ `/v1` URLSearchParams. */
export function mapMapboxParams(input: URLSearchParams, mode: 'suggest' | 'forward' | 'reverse'): URLSearchParams {
  const out = new URLSearchParams()

  if (mode === 'reverse') {
    const lat = input.get('latitude') ?? input.get('lat')
    const lng = input.get('longitude') ?? input.get('lng')
    if (lat !== null) out.set('lat', lat)
    if (lng !== null) out.set('lng', lng)
  }
  else {
    const q = input.get('q')
    if (q !== null) out.set('q', q)
  }

  const sessionToken = input.get('session_token')
  if (sessionToken) out.set('session_token', sessionToken)

  const country = input.get('country')
  if (country) out.set('countries', country.toUpperCase())

  const language = input.get('language')
  if (language) out.set('language', language)

  const limit = input.get('limit')
  if (limit) out.set('limit', limit)

  const bbox = input.get('bbox')
  if (bbox) out.set('bbox', bbox)

  // Mapbox proximity is `lng,lat`; MapsHQ is `lat,lng`
  const prox = input.get('proximity')
  if (prox && prox.toLowerCase() !== 'ip') {
    const parts = prox.split(',').map(s => s.trim())
    if (parts.length === 2)
      out.set('proximity', `${parts[1]},${parts[0]}`)
  }

  const rawTypes = input.get('types')
  if (rawTypes) {
    const mapped = [...new Set(rawTypes.split(',').map(t => MAPBOX_TYPE_MAP[t.trim().toLowerCase()]).filter(Boolean))]
    if (mapped.length > 0) out.set('types', mapped.join(','))
  }

  const poiCat = input.get('poi_category')
  if (poiCat) out.set('categories', poiCat)

  return out
}

interface MapsHQResultLike {
  id?: string
  label?: string
  text?: string
  type?: string
  placeType?: string
  center?: { lat: number, lng: number }
  coordinates?: { lat: number, lng: number }
  lat?: number
  lng?: number
  properties?: Record<string, string | null | undefined>
  components?: Record<string, string | null | undefined>
  country?: string
  distance?: number
}

/** Mapbox names a street its own feature type; ts-maps' `placeType` calls it an address without a number. */
function mapboxFeatureType(item: MapsHQResultLike): string {
  const kind = item.placeType ?? item.type ?? 'address'
  return kind === 'address' && item.properties?.type === 'street' ? 'street' : kind
}

function buildMapboxContext(c: Record<string, string | null | undefined> = {}) {
  const ctx: Record<string, unknown> = {}
  const houseNumber = c.house_number ?? c.housenumber
  if (c.country || c.country_code)
    ctx.country = { name: c.country ?? countryName(c.country_code!), country_code: (c.country_code ?? '').toUpperCase() }
  if (c.state)
    ctx.region = { name: c.state, ...(c.state_code ? { region_code: c.state_code } : {}) }
  if (c.postcode)
    ctx.postcode = { name: c.postcode }
  if (c.city)
    ctx.place = { name: c.city }
  if (c.district)
    ctx.neighborhood = { name: c.district }
  if (c.street)
    ctx.street = { name: c.street }
  if (houseNumber)
    ctx.address = { address_number: houseNumber, street_name: c.street ?? '' }
  return ctx
}

/** Convert MapsHQ `/v1/suggest` body into Mapbox Search Box `suggest` shape. */
export function toMapboxSuggestResponse(native: { results?: MapsHQResultLike[], attribution?: string }): Record<string, unknown> {
  const suggestions = (native.results ?? []).map((item) => {
    const label = String(item.label ?? item.text ?? '')
    const parts = label.split(',').map(s => s.trim())
    const props = item.properties ?? item.components
    return {
      name: parts[0] ?? label,
      mapbox_id: String(item.id ?? ''),
      feature_type: mapboxFeatureType(item),
      full_address: label,
      place_formatted: parts.slice(1).join(', '),
      context: buildMapboxContext(props),
      ...(typeof item.distance === 'number' ? { distance: Math.round(item.distance) } : {}),
    }
  })
  return {
    suggestions,
    attribution: native.attribution || '© MapsHQ, © OpenStreetMap contributors',
  }
}

/** Convert MapsHQ feature(s) into a Mapbox Search Box GeoJSON FeatureCollection (`retrieve`, `forward`, `reverse`). */
export function toMapboxFeatureCollection(
  features: MapsHQResultLike[],
  attribution?: string,
): Record<string, unknown> {
  return {
    type: 'FeatureCollection',
    features: features.map((f) => {
      const lat = f.center?.lat ?? f.coordinates?.lat ?? f.lat ?? 0
      const lng = f.center?.lng ?? f.coordinates?.lng ?? f.lng ?? 0
      const label = String(f.label ?? f.text ?? '')
      const parts = label.split(',').map(s => s.trim())
      const props = f.properties ?? f.components
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: {
          name: parts[0] ?? label,
          mapbox_id: String(f.id ?? ''),
          feature_type: mapboxFeatureType(f),
          full_address: label,
          place_formatted: parts.slice(1).join(', '),
          coordinates: { latitude: lat, longitude: lng },
          context: buildMapboxContext(props),
        },
      }
    }),
    attribution: attribution || '© MapsHQ, © OpenStreetMap contributors',
  }
}

/** Map a Mapbox Directions profile (`driving`, `driving-traffic`, `walking`, `cycling`) to MapsHQ's profile. */
export function mapMapboxDirectionsProfile(raw: string): 'driving' | 'walking' | 'cycling' | null {
  switch (raw.trim().toLowerCase()) {
    case 'driving':
    case 'driving-traffic':
      return 'driving'
    case 'walking':
      return 'walking'
    case 'cycling':
      return 'cycling'
    default:
      return null
  }
}

/** Parse Mapbox Directions `lng,lat;lng,lat` path parameter into `{ lat, lng }[]`. */
export function parseMapboxDirectionsCoordinates(raw: string): Array<{ lat: number, lng: number }> | null {
  const parts = raw.split(';').map(s => s.trim()).filter(Boolean)
  if (parts.length < 2)
    return null
  const out: Array<{ lat: number, lng: number }> = []
  for (const part of parts) {
    const rawPair = part.split(',').map(s => s.trim())
    if (rawPair.length !== 2 || !rawPair[0] || !rawPair[1])
      return null
    const lng = Number(rawPair[0])
    const lat = Number(rawPair[1])
    if (!Number.isFinite(lng) || !Number.isFinite(lat))
      return null
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180)
      return null
    out.push({ lat, lng })
  }
  return out
}

/** Convert MapsHQ `/v1/directions` JSON into Mapbox Directions API v5 response shape. */
export function toMapboxDirectionsResponse(
  native: { routes?: Array<{ distance?: number, duration?: number, geometry?: unknown, steps?: unknown[], summary?: string }> },
  waypoints: Array<{ lat: number, lng: number }>,
): Record<string, unknown> {
  const routes = (native.routes ?? []).map(route => ({
    weight_name: 'auto',
    weight: route.duration ?? 0,
    duration: route.duration ?? 0,
    distance: route.distance ?? 0,
    geometry: route.geometry,
    legs: [
      {
        summary: route.summary ?? '',
        duration: route.duration ?? 0,
        distance: route.distance ?? 0,
        steps: route.steps ?? [],
      },
    ],
  }))
  return {
    code: routes.length > 0 ? 'Ok' : 'NoRoute',
    routes,
    waypoints: waypoints.map((wp, idx) => ({
      name: '',
      location: [wp.lng, wp.lat],
      distance: 0,
      waypoint_index: idx,
    })),
  }
}
