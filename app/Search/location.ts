/**
 * Answers for queries that are already a location (#150): a coordinate pair
 * or a plus code, as `parseLocationInput` reads them. They are never sent to
 * the text index; the point is located directly, then named after the
 * nearest place, as place-level reverse geocoding (#56) names a point.
 *
 * Each result's `center` is the point itself (the middle of a plus code's
 * cell), never the place's. Its `text` leads with what was typed, normalized
 * (`48.85840°N 2.29450°E`, `8FW4V75V+8Q`), then the place, so a typeahead
 * shows the location on the first line and where it is on the second. Far
 * from any place (the open sea) the result is the location alone.
 *
 * A short plus code (`V75V+8Q`) names one cell in every 20° (or 1°, or
 * 0.05°) square, so it is recovered near a reference point: the request's
 * `lat`/`lng`, else the place named after the code (`V75V+8Q Paris`). With
 * neither there is nothing to recover it against and the answer is empty.
 */

import type { LocationInput } from './Query/LocationInput'
import type { GeoParams } from './params'
import type { LatLng, StreetIndex } from './StreetIndex'
import type { MapsHqResult, ResultEnvelope } from './types'
import { encodePointId } from './FeatureId'
import { formatResults } from './format'
import { foldText } from './normalize'
import { countryAt } from './Query/countryAt'
import { decodePlusCode, encodePlusCode, recoverNearest } from './Query/plusCode'
import { haversineMeters } from './StreetIndex'

export interface LocationDeps {
  index: StreetIndex
  attribution: (sources: readonly string[]) => string
}

export interface LocationOptions {
  /** Farthest the naming place may be from the point. Default 25 km, as reverse geocoding. */
  maxMeters?: number
  /** Include a plus code's cell as `bbox`. `/v1/suggest` omits bboxes (ADR 0004). Default true. */
  bbox?: boolean
  /** Request deadline / cancellation signal. */
  signal?: AbortSignal
}

const DEFAULT_MAX_METERS = 25_000

interface Located {
  point: LatLng
  /** What the result's text leads with. */
  label: string
  kind: LocationInput['kind']
  /** The full plus code of the point: the one typed (or recovered), else the point's own. */
  plusCode: string
  bbox?: [number, number, number, number]
}

/** `48.85840°N 2.29450°E`: five decimals (about 1 m), hemisphere letters, no comma to split a label at. */
export function formatCoordinate(point: LatLng): string {
  const part = (value: number, positive: string, negative: string): string =>
    `${Math.abs(value).toFixed(5)}°${value < 0 ? negative : positive}`
  return `${part(point.lat, 'N', 'S')} ${part(point.lng, 'E', 'W')}`
}

/** Where a short code is recovered: the request's proximity, else the top place its locality names. */
async function referenceFor(input: Extract<LocationInput, { kind: 'plus_code' }>, params: GeoParams, deps: LocationDeps, signal?: AbortSignal): Promise<LatLng | null> {
  if (params.proximity)
    return params.proximity
  if (!input.locality)
    return null
  const text = foldText(input.locality)
  if (!text)
    return null
  const [hits = []] = await deps.index.search([{
    text,
    kinds: ['place'],
    prefix: false,
    dropTokens: true,
    limit: 1,
    ...(params.countries ? { countries: params.countries } : {}),
  }], { ...(signal ? { signal } : {}) })
  return hits[0]?.document.location ?? null
}

async function locate(input: LocationInput, params: GeoParams, deps: LocationDeps, signal?: AbortSignal): Promise<Located[]> {
  if (input.kind === 'coordinate') {
    let points = input.candidates
    // A typed coordinate is unambiguous about where it is; the filters only choose between two readings.
    if (points.length > 1 && params.countries?.length) {
      const inside = points.filter(p => params.countries!.includes(countryAt(p) ?? ''))
      if (inside.length)
        points = inside
    }
    if (points.length > 1 && params.proximity) {
      const from = params.proximity
      points = [...points].sort((a, b) => haversineMeters(from, a) - haversineMeters(from, b))
    }
    return points.map(point => ({ point, label: formatCoordinate(point), kind: 'coordinate', plusCode: encodePlusCode(point) }))
  }

  let code = input.code
  if (!input.full) {
    const reference = await referenceFor(input, params, deps, signal)
    if (!reference)
      return []
    code = recoverNearest(code, reference)
  }
  const area = decodePlusCode(code)
  return [{
    point: area.center,
    // A short code reads best as typed, beside the place that recovers it.
    label: input.full ? code : input.code,
    kind: 'plus_code',
    plusCode: code,
    bbox: [area.west, area.south, area.east, area.north],
  }]
}

/** The `/v1/suggest` and `/v1/search` body for a location query. */
export async function resolveLocation(input: LocationInput, params: GeoParams, deps: LocationDeps, options: LocationOptions = {}): Promise<ResultEnvelope> {
  const maxMeters = options.maxMeters ?? DEFAULT_MAX_METERS
  const located = (await locate(input, params, deps, options.signal)).slice(0, Math.max(1, params.limit))
  const sources = new Set<string>()
  const results: MapsHqResult[] = []

  for (const [i, loc] of located.entries()) {
    const [place] = await deps.index.nearest(
      { point: loc.point, kinds: ['place'], maxMeters, limit: 1, ...(params.countries ? { countries: params.countries } : {}) },
      { ...(options.signal ? { signal: options.signal } : {}) },
    )
    const id = encodePointId(loc.point)
    // The typed order is the likelier reading; the swapped one follows.
    const relevance = i === 0 ? 1 : 0.5
    let named: MapsHqResult | undefined
    if (place) {
      const source = place.document.source ?? 'mapshq'
      named = formatResults([{ document: place.document, location: loc.point, source, relevance }], '', { bbox: false, ...(params.language ? { language: params.language } : {}) }).results[0]
      if (named)
        sources.add(source)
    }
    const props = named?.properties ?? {}
    const country = (props.country_code as string | undefined) ?? countryAt(loc.point)?.toLowerCase() ?? null
    const result: MapsHqResult = {
      id,
      text: named ? `${loc.label}, ${named.text}` : loc.label,
      center: { lat: loc.point.lat, lng: loc.point.lng },
      relevance,
      properties: {
        id,
        name: loc.label,
        type: loc.kind,
        input_kind: loc.kind,
        plus_code: loc.plusCode,
        city: props.city ?? null,
        state: props.state ?? null,
        country_code: country,
        // The place the location is named after, and how far it is.
        ...(place && named ? { near: named.text, near_meters: Math.round(place.distanceMeters ?? 0) } : {}),
        source: named ? props.source : 'mapshq',
      },
    }
    if (loc.bbox && options.bbox !== false)
      result.bbox = loc.bbox
    results.push(result)
  }
  return { results, attribution: deps.attribution([...sources]) }
}
