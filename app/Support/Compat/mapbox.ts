/**
 * Pure request and response mappers for Mapbox Search Box API v1 compatibility (#190).
 *
 * Maps Mapbox Search Box `suggest`, `retrieve/{id}`, `forward`, and `reverse`
 * parameters onto native MapsHQ `/v1` search parameters and converts responses
 * back to the Mapbox Search Box JSON schema with `mapbox_id` backed by MapsHQ
 * stable IDs (`mhq:...`).
 */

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
  { parameter: 'types', status: 'approximated', notes: 'Mapbox types (`address,street,place,postcode,poi`) mapped to MapsHQ result types' },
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
  district: 'place',
  region: 'place',
  country: 'place',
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
  coordinates?: { lat: number, lng: number }
  lat?: number
  lng?: number
  components?: Record<string, string | null | undefined>
  country?: string
  distance?: number
}

function buildMapboxContext(c: Record<string, string | null | undefined> = {}) {
  const ctx: Record<string, unknown> = {}
  if (c.country || c.country_code)
    ctx.country = { name: c.country ?? c.country_code, country_code: (c.country_code ?? '').toUpperCase() }
  if (c.state)
    ctx.region = { name: c.state, ...(c.state_code ? { region_code: c.state_code } : {}) }
  if (c.postcode)
    ctx.postcode = { name: c.postcode }
  if (c.city)
    ctx.place = { name: c.city }
  if (c.street)
    ctx.street = { name: c.street }
  if (c.house_number)
    ctx.address = { address_number: c.house_number, street_name: c.street ?? '' }
  return ctx
}

/** Convert MapsHQ `/v1/suggest` body into Mapbox Search Box `suggest` shape. */
export function toMapboxSuggestResponse(native: { results?: MapsHQResultLike[], attribution?: string }): Record<string, unknown> {
  const suggestions = (native.results ?? []).map((item) => {
    const label = String(item.label ?? item.text ?? '')
    const parts = label.split(',').map(s => s.trim())
    return {
      name: parts[0] ?? label,
      mapbox_id: String(item.id ?? ''),
      feature_type: item.type ?? 'address',
      full_address: label,
      place_formatted: parts.slice(1).join(', '),
      context: buildMapboxContext(item.components),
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
      const lat = f.coordinates?.lat ?? f.lat ?? 0
      const lng = f.coordinates?.lng ?? f.lng ?? 0
      const label = String(f.label ?? f.text ?? '')
      const parts = label.split(',').map(s => s.trim())
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: {
          name: parts[0] ?? label,
          mapbox_id: String(f.id ?? ''),
          feature_type: f.type ?? 'address',
          full_address: label,
          place_formatted: parts.slice(1).join(', '),
          coordinates: { latitude: lat, longitude: lng },
          context: buildMapboxContext(f.components),
        },
      }
    }),
    attribution: attribution || '© MapsHQ, © OpenStreetMap contributors',
  }
}
