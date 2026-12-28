/**
 * Pure request and response mappers for Google Places Autocomplete & Place
 * Details compatibility (#191).
 *
 * Only maps fields backed by MapsHQ data; unavailable business fields
 * (photos, reviews, opening_hours, rating, price_level) are NEVER fabricated
 * and are explicitly documented as absent in `GOOGLE_COMPAT_TABLE`.
 */

import type { CompatEntry } from './mapbox'
import { countryName } from '../countryName'

export const GOOGLE_COMPAT_TABLE: readonly CompatEntry[] = [
  { parameter: 'input', status: 'supported', notes: 'Mapped to MapsHQ `q`' },
  { parameter: 'key', status: 'supported', notes: 'Mapped to MapsHQ API key' },
  { parameter: 'sessiontoken', status: 'supported', notes: 'Mapped to MapsHQ `session_token` (predictions + details = 1 session)' },
  { parameter: 'components=country:XX|country:YY', status: 'supported', notes: 'Parsed into MapsHQ `countries`' },
  { parameter: 'location & radius', status: 'approximated', notes: 'Mapped to MapsHQ `proximity` bias' },
  { parameter: 'language', status: 'supported', notes: 'Mapped directly to MapsHQ `language`' },
  { parameter: 'types', status: 'approximated', notes: 'address/geocode/establishment mapped to MapsHQ result types' },
  { parameter: 'place_id', status: 'supported', notes: 'Backed by MapsHQ stable feature id (`mhq:...`)' },
  { parameter: 'address / latlng (Geocode API)', status: 'supported', notes: 'Mapped to MapsHQ `/v1/search` (forward) and `/v1/reverse` (reverse)' },
  { parameter: 'photos / reviews / opening_hours / rating / price_level', status: 'unsupported', notes: 'Absent; never fabricated' },
]

const GOOGLE_TYPE_MAP: Record<string, string> = {
  address: 'address',
  geocode: 'address,street,place,district,region,country,postcode',
  establishment: 'poi',
  '(regions)': 'place,district,region,country,postcode',
  '(cities)': 'place',
}

/** Parse Google `components=country:us|country:ca` into ISO-2 codes. */
export function parseGoogleComponentsCountries(raw: string | null): string[] {
  if (!raw) return []
  const codes: string[] = []
  for (const part of raw.split('|')) {
    const m = /^country:([a-z]{2})$/i.exec(part.trim())
    if (m) codes.push(m[1]!.toUpperCase())
  }
  return [...new Set(codes)]
}

/** Translate Google Places Autocomplete query params into MapsHQ `/v1/suggest` params. */
export function mapGoogleAutocompleteParams(input: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams()
  const q = input.get('input')
  if (q !== null) out.set('q', q)

  const st = input.get('sessiontoken') ?? input.get('session_token')
  if (st) out.set('session_token', st)

  const countries = parseGoogleComponentsCountries(input.get('components'))
  if (countries.length > 0) out.set('countries', countries.join(','))

  const loc = input.get('location')
  if (loc) out.set('proximity', loc)

  const lang = input.get('language')
  if (lang) out.set('language', lang)

  const rawTypes = input.get('types')
  if (rawTypes && GOOGLE_TYPE_MAP[rawTypes.trim().toLowerCase()])
    out.set('types', GOOGLE_TYPE_MAP[rawTypes.trim().toLowerCase()]!)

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
  bbox?: [number, number, number, number]
  lat?: number
  lng?: number
  properties?: Record<string, string | null | undefined>
  components?: Record<string, string | null | undefined>
}

function propsOf(feature: MapsHQResultLike): Record<string, string | null | undefined> {
  return feature.properties ?? feature.components ?? {}
}

function pointOf(feature: MapsHQResultLike): { lat: number, lng: number } {
  return {
    lat: feature.center?.lat ?? feature.coordinates?.lat ?? feature.lat ?? 0,
    lng: feature.center?.lng ?? feature.coordinates?.lng ?? feature.lng ?? 0,
  }
}

function googleFeatureType(item: MapsHQResultLike): string | undefined {
  const kind = item.placeType ?? item.type
  return kind === 'address' && propsOf(item).type === 'street' ? 'street' : kind
}

function googleTypesFor(type?: string): string[] {
  switch (type) {
    case 'address': return ['street_address', 'geocode']
    case 'street': return ['route', 'geocode']
    case 'postcode': return ['postal_code', 'geocode']
    case 'poi': return ['point_of_interest', 'establishment']
    case 'district': return ['administrative_area_level_2', 'political', 'geocode']
    case 'region': return ['administrative_area_level_1', 'political', 'geocode']
    case 'country': return ['country', 'political', 'geocode']
    default: return ['locality', 'political', 'geocode']
  }
}

function googleLocationType(confidence?: string | null): string {
  switch (confidence) {
    case 'rooftop': return 'ROOFTOP'
    case 'interpolated': return 'RANGE_INTERPOLATED'
    case 'street': return 'GEOMETRIC_CENTER'
    default: return 'APPROXIMATE'
  }
}

function buildGoogleAddressComponents(c: Record<string, string | null | undefined>): Array<{ long_name: string, short_name: string, types: string[] }> {
  const addressComponents: Array<{ long_name: string, short_name: string, types: string[] }> = []
  const houseNumber = c.house_number ?? c.housenumber
  if (houseNumber)
    addressComponents.push({ long_name: houseNumber, short_name: houseNumber, types: ['street_number'] })
  if (c.unit)
    addressComponents.push({ long_name: c.unit, short_name: c.unit, types: ['subpremise'] })
  if (c.street)
    addressComponents.push({ long_name: c.street, short_name: c.street, types: ['route'] })
  if (c.district)
    addressComponents.push({ long_name: c.district, short_name: c.district, types: ['sublocality_level_1', 'sublocality', 'political'] })
  if (c.city)
    addressComponents.push({ long_name: c.city, short_name: c.city, types: ['locality', 'political'] })
  if (c.state)
    addressComponents.push({ long_name: c.state, short_name: c.state_code ?? c.state, types: ['administrative_area_level_1', 'political'] })
  if (c.postcode)
    addressComponents.push({ long_name: c.postcode, short_name: c.postcode, types: ['postal_code'] })
  if (c.country || c.country_code)
    addressComponents.push({ long_name: c.country ?? countryName(c.country_code!), short_name: (c.country_code ?? c.country!).toUpperCase(), types: ['country', 'political'] })
  return addressComponents
}

/** Convert MapsHQ `/v1/suggest` response into Google Places Autocomplete JSON. */
export function toGoogleAutocompleteResponse(native: { results?: MapsHQResultLike[], attribution?: string }): Record<string, unknown> {
  const results = native.results ?? []
  const predictions = results.map((r) => {
    const description = String(r.label ?? r.text ?? '')
    const parts = description.split(',').map(s => s.trim())
    const mainText = parts[0] ?? description
    const secondaryText = parts.slice(1).join(', ')
    return {
      description,
      place_id: String(r.id ?? ''),
      structured_formatting: {
        main_text: mainText,
        secondary_text: secondaryText,
      },
      types: googleTypesFor(googleFeatureType(r)),
    }
  })
  return {
    status: predictions.length > 0 ? 'OK' : 'ZERO_RESULTS',
    predictions,
    html_attributions: native.attribution ? [native.attribution] : [],
  }
}

/** Convert a MapsHQ feature into Google Place Details `result` (no fabricated business fields). */
export function toGooglePlaceDetailsResponse(
  feature: MapsHQResultLike | null | undefined,
  attribution?: string,
): Record<string, unknown> {
  if (!feature) {
    return { status: 'NOT_FOUND', html_attributions: [] }
  }
  const c = propsOf(feature)
  const { lat, lng } = pointOf(feature)
  const formattedAddress = String(feature.label ?? feature.text ?? '')

  return {
    status: 'OK',
    html_attributions: attribution ? [attribution] : [],
    result: {
      place_id: String(feature.id ?? ''),
      name: formattedAddress.split(',')[0]?.trim() ?? formattedAddress,
      formatted_address: formattedAddress,
      address_components: buildGoogleAddressComponents(c),
      geometry: {
        location: { lat, lng },
        location_type: googleLocationType(c.confidence),
        ...(feature.bbox && feature.bbox.length === 4
          ? {
              viewport: {
                southwest: { lat: feature.bbox[1], lng: feature.bbox[0] },
                northeast: { lat: feature.bbox[3], lng: feature.bbox[2] },
              },
            }
          : {}),
      },
      types: googleTypesFor(googleFeatureType(feature)),
    },
  }
}

/** Translate Google Geocoding API query params (`address` or `latlng`) into MapsHQ params. */
export function mapGoogleGeocodeParams(input: URLSearchParams): { mode: 'forward' | 'reverse', params: URLSearchParams } {
  const out = new URLSearchParams()
  const lang = input.get('language')
  if (lang) out.set('language', lang)

  const latlng = input.get('latlng')?.trim()
  if (latlng) {
    const parts = latlng.split(',').map(s => s.trim())
    if (parts.length === 2) {
      out.set('lat', parts[0]!)
      out.set('lng', parts[1]!)
    }
    return { mode: 'reverse', params: out }
  }

  const address = input.get('address')?.trim() ?? ''
  if (address) out.set('q', address)
  const countries = parseGoogleComponentsCountries(input.get('components'))
  if (countries.length > 0) out.set('countries', countries.join(','))
  const region = input.get('region')?.trim()
  if (!countries.length && region && /^[a-z]{2}$/i.test(region))
    out.set('countries', region.toUpperCase())
  return { mode: 'forward', params: out }
}

/** Convert MapsHQ `/v1/search` or `/v1/reverse` response into Google Geocoding API JSON. */
export function toGoogleGeocodeResponse(native: { results?: MapsHQResultLike[], attribution?: string }): Record<string, unknown> {
  const results = (native.results ?? []).map((feature) => {
    const c = propsOf(feature)
    const { lat, lng } = pointOf(feature)
    return {
      place_id: String(feature.id ?? ''),
      formatted_address: String(feature.label ?? feature.text ?? ''),
      address_components: buildGoogleAddressComponents(c),
      geometry: {
        location: { lat, lng },
        location_type: googleLocationType(c.confidence),
        ...(feature.bbox && feature.bbox.length === 4
          ? {
              viewport: {
                southwest: { lat: feature.bbox[1], lng: feature.bbox[0] },
                northeast: { lat: feature.bbox[3], lng: feature.bbox[2] },
              },
            }
          : {}),
      },
      types: googleTypesFor(googleFeatureType(feature)),
    }
  })
  return {
    status: results.length > 0 ? 'OK' : 'ZERO_RESULTS',
    results,
  }
}
