/**
 * Response shaping for `/v1` geocoding endpoints:
 *
 * - `?format=json` (default) or `?format=geojson` (RFC 7946 `FeatureCollection`
 *   with `application/geo+json` content type).
 * - `?fields=...` comma-separated allowlisted field mask (`id,text,center,
 *   bbox,placeType,relevance,properties,properties.<key>`), trimming result
 *   payloads cleanly without leaking unrequested fields.
 */

import type { MapsHqResult } from '../Search/types'
import { invalidParameter } from './ApiError'

export type ResponseFormat = 'json' | 'geojson'

export interface FieldMask {
  top: Set<string>
  /** When non-empty, only these keys inside `properties` are retained. */
  properties: Set<string>
  /** True when `properties` as a whole was requested. */
  allProperties: boolean
}

const ALLOWED_TOP_FIELDS = new Set(['id', 'text', 'center', 'bbox', 'placeType', 'relevance', 'properties'])
const VALID_PROP_KEY = /^[a-z][a-z0-9_]{0,39}$/i
const MAX_FIELDS = 25

/** Parse `?format=` (`json` or `geojson`). */
export function parseResponseFormat(raw: unknown): ResponseFormat {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!value || value === 'json')
    return 'json'
  if (value === 'geojson')
    return 'geojson'
  throw invalidParameter('format', 'format must be "json" or "geojson"')
}

/** Parse `?fields=` into a structured allowlisted field mask, or null if omitted. */
export function parseFieldMask(raw: unknown): FieldMask | null {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text)
    return null
  const parts = text.split(',').map(s => s.trim()).filter(Boolean)
  if (parts.length === 0)
    return null
  if (parts.length > MAX_FIELDS)
    throw invalidParameter('fields', `fields may list at most ${MAX_FIELDS} entries`)

  const top = new Set<string>()
  const properties = new Set<string>()
  let allProperties = false

  for (const part of parts) {
    if (part.startsWith('properties.')) {
      const propKey = part.slice('properties.'.length)
      if (!VALID_PROP_KEY.test(propKey))
        throw invalidParameter('fields', `Unknown property field "${part}"`)
      top.add('properties')
      properties.add(propKey)
      continue
    }
    if (!ALLOWED_TOP_FIELDS.has(part))
      throw invalidParameter('fields', `Unknown field "${part}"; allowed: ${[...ALLOWED_TOP_FIELDS].join(', ')} or properties.<name>`)
    top.add(part)
    if (part === 'properties')
      allProperties = true
  }

  return { top, properties, allProperties }
}

/** Apply a field mask to an array of `GeocodingResult` objects. */
export function maskResults(results: readonly MapsHqResult[], mask: FieldMask | null): Array<Record<string, unknown>> {
  if (!mask)
    return results as unknown as Array<Record<string, unknown>>
  return results.map((item) => {
    const out: Record<string, unknown> = {}
    const record = item as unknown as Record<string, unknown>
    for (const key of mask.top) {
      if (key === 'properties') {
        const props = item.properties as Record<string, unknown> | undefined
        if (!props) continue
        if (mask.allProperties) {
          out.properties = props
        }
        else {
          const picked: Record<string, unknown> = {}
          for (const propKey of mask.properties) {
            if (propKey in props)
              picked[propKey] = props[propKey]
          }
          out.properties = picked
        }
      }
      else if (key in record && record[key] !== undefined) {
        out[key] = record[key]
      }
    }
    return out
  })
}

export interface EnvelopeInput {
  results: readonly MapsHqResult[]
  attribution?: string
  storage?: string
  debug?: unknown
}

/** Convert a MapsHQ result envelope into an RFC 7946 GeoJSON `FeatureCollection`. */
export function toGeoJsonFeatureCollection(envelope: EnvelopeInput, mask: FieldMask | null): Record<string, unknown> {
  const features = envelope.results.map((item) => {
    const rawProps = (item.properties ?? {}) as Record<string, unknown>
    let properties: Record<string, unknown>
    if (mask && !mask.allProperties && mask.properties.size > 0) {
      properties = {}
      for (const k of mask.properties) {
        if (k in rawProps) properties[k] = rawProps[k]
      }
      if (mask.top.has('text')) properties.text = item.text
      if (mask.top.has('placeType')) properties.placeType = item.placeType
      if (mask.top.has('relevance')) properties.relevance = item.relevance
    }
    else {
      properties = {
        text: item.text,
        placeType: item.placeType,
        relevance: item.relevance,
        ...rawProps,
      }
    }
    return {
      type: 'Feature',
      id: item.id,
      geometry: {
        type: 'Point',
        coordinates: [item.center.lng, item.center.lat],
      },
      ...(item.bbox ? { bbox: item.bbox } : {}),
      properties,
    }
  })

  return {
    type: 'FeatureCollection',
    features,
    ...(envelope.attribution !== undefined ? { attribution: envelope.attribution } : {}),
    ...(envelope.storage !== undefined ? { storage: envelope.storage } : {}),
    ...(envelope.debug !== undefined ? { debug: envelope.debug } : {}),
  }
}

/** Format an envelope according to `?format=` and `?fields=`, setting `Content-Type`. */
export function serializeGeocodeEnvelope(
  envelope: EnvelopeInput,
  headers: Headers,
  format: ResponseFormat,
  mask: FieldMask | null,
): string {
  if (format === 'geojson') {
    headers.set('Content-Type', 'application/geo+json')
    return JSON.stringify(toGeoJsonFeatureCollection(envelope, mask))
  }
  if (!mask)
    return JSON.stringify(envelope)
  return JSON.stringify({
    ...envelope,
    results: maskResults(envelope.results, mask),
  })
}
