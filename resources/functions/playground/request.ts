/**
 * What the native Playground (#135) and Quick Geocode (#136) send and show.
 *
 * The requests, paths and curl text are the web playground's own
 * (`resources/components/PlaygroundState.ts`), so both clients ask the same
 * question; this file only turns the screens' text fields into that state and
 * the API's answer (`{ results, debug }`) into rows a native screen can draw.
 */

import type { DebugEntry, LatLng, PlaygroundQuery, PlaygroundResult } from '../../components/PlaygroundState'
import { clampLimit, debugFor, emptyQuery, latLng, parseCountries, PLAYGROUND_TYPES } from '../../components/PlaygroundState'

/** `GET /api/playground/map`: the native map's tiles, their key, and the style layers of each appearance. */
export interface NativeMapStyle {
  url: string
  key: string
  layers: Record<'light' | 'dark', Array<Record<string, unknown>>>
}

/** The native `Map` props that draw MapsHQ's own vector tiles; none until the style has loaded. */
export function vectorMapProps(style: NativeMapStyle | null, scheme: 'light' | 'dark'): { vectorTiles?: { url: string, layers: Array<Record<string, unknown>> }, requestHeaders?: Record<string, string> } {
  return style ? { vectorTiles: { url: style.url, layers: style.layers[scheme] }, requestHeaders: { 'X-MapsHQ-Key': style.key } } : {}
}

/** The server's cap on `limit` (`config/mapshq.ts` `params.maxLimit`); a test keeps the two equal. */
export const MAX_RESULTS = 10

/** One result as `/v1` returns it: the id sits beside the ts-maps shape. */
export type GeocodeResult = PlaygroundResult & { id?: string }

/** The body of suggest, search and retrieve. */
export interface GeocodeAnswer {
  results?: GeocodeResult[]
  debug?: DebugEntry[]
}

/** The screens' controls, as typed. */
export interface SearchFields {
  q: string
  sessionToken: string
  countries?: string
  near?: LatLng | null
  language?: string
  limit?: string | number
  types?: string
}

export interface NativeSuggestionItem {
  id: string
  title: string
  subtitle?: string
}

/** One result in the ranking inspector. */
export interface InspectorRow {
  id: string
  label: string
  parts: string
}

/** The suggest request the controls stand for; anything the API would refuse is left out. */
export function suggestQuery(fields: SearchFields): PlaygroundQuery {
  const known = PLAYGROUND_TYPES as readonly string[]
  return {
    ...emptyQuery('suggest'),
    q: fields.q.trim(),
    sessionToken: fields.sessionToken,
    countries: parseCountries(fields.countries ?? ''),
    proximity: fields.near ?? null,
    language: (fields.language ?? '').trim(),
    limit: clampLimit(fields.limit, MAX_RESULTS),
    types: [...new Set((fields.types ?? '').split(',').map(t => t.trim().toLowerCase()).filter(t => known.includes(t)))],
  }
}

export function resultId(result: GeocodeResult): string {
  return String(result.id ?? result.properties?.id ?? '')
}

/** Where a result is, or null when the answer has no usable point. */
export function resultPoint(result: GeocodeResult): LatLng | null {
  return latLng(result.center?.lat, result.center?.lng)
}

/** Popover rows: the formatted text, split after its first part (`street, rest`). */
export function toNativeSuggestions(results: readonly GeocodeResult[]): NativeSuggestionItem[] {
  return results.filter(resultId).map((result) => {
    const [title = '', ...rest] = String(result.text ?? '').split(', ')
    const id = resultId(result)
    return rest.length ? { id, title, subtitle: rest.join(', ') } : { id, title: title || id }
  })
}

/** Map markers, `[latitude, longitude]` as Craft's `Map` reads them. */
export function toMarkers(results: readonly GeocodeResult[]): Array<{ id: string, geometry: number[], title: string }> {
  return results.flatMap((result) => {
    const point = resultPoint(result)
    return point ? [{ id: resultId(result), geometry: [point.lat, point.lng], title: String(result.text ?? '') }] : []
  })
}

function share(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '–'
}

/** The score parts of every listed result, in ranked order. */
export function inspectorRows(results: readonly GeocodeResult[], debug: readonly DebugEntry[]): InspectorRow[] {
  return results.map((result) => {
    const entry = debugFor(result, debug)
    const confidence = `confidence: ${String(result.properties?.confidence ?? 'unknown')}`
    return {
      id: resultId(result),
      label: String(result.text ?? ''),
      parts: entry
        ? [confidence, `text band: ${entry.bucket}`, `distance: ${share(entry.distance)}`, `importance: ${share(entry.importance)}`, `house number: ${share(entry.number)}`].join(' · ')
        : `${confidence} · no score parts`,
    }
  })
}
