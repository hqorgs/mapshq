/**
 * POI search schema and document helpers (#145, docs/benchmarks/poi.md).
 *
 * Overture Maps `places` theme (CDLA Permissive 2.0) documents share the
 * engine-neutral `StreetDocument` shape (`kind: 'poi'`) so suggest, search,
 * retrieve and category search (#151) query one unified Tier 1 interface.
 */

import type { SearchCollectionSchema } from '@stacksjs/types'
import type { StreetDocument } from '../StreetIndex'
import { foldText } from '../normalize'
import { streetIdOfKey } from '../../Data/StreetKey'

export const OVERTURE_PLACES_SOURCE = {
  slug: 'overture-places',
  name: 'Overture Maps Places',
  licence: 'CDLA-Permissive-2.0',
  attribution: 'Overture Maps Foundation (places), CDLA-Permissive-2.0',
} as const

/** Dedicated Typesense schema for the `pois` collection (~185 B/doc). */
export const POI_COLLECTION_SCHEMA: SearchCollectionSchema = {
  fields: [
    { name: 'kind', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'name_alt', type: 'string[]', optional: true },
    { name: 'category', type: 'string' },
    { name: 'categories', type: 'string[]', optional: true },
    { name: 'locality', type: 'string[]', optional: true },
    { name: 'region', type: 'string[]', optional: true },
    { name: 'postcodes', type: 'string[]', optional: true },
    { name: 'country', type: 'string' },
    { name: 'location', type: 'geopoint' },
    { name: 'importance', type: 'int32' },
    { name: 'd_name', type: 'string', index: false, optional: true },
    { name: 'd_street', type: 'string', index: false, optional: true },
    { name: 'd_locality', type: 'string', index: false, optional: true },
    { name: 'd_region', type: 'string', index: false, optional: true },
    { name: 'd_postcode', type: 'string', index: false, optional: true },
    { name: 'source', type: 'string', index: false, optional: true },
  ],
  defaultSortingField: 'importance',
  tokenSeparators: ['-', '/', '\'', '.', ','],
}

const HIGH_WEIGHT_CATEGORIES = new Set([
  'airport', 'hospital', 'train_station', 'transit', 'university', 'landmark',
  'stadium', 'museum', 'monument', 'ferry_terminal',
])

const MEDIUM_WEIGHT_CATEGORIES = new Set([
  'hotel', 'park', 'library', 'supermarket', 'grocery', 'pharmacy', 'fuel',
  'ev_charging', 'school', 'post_office', 'parking', 'cinema', 'shopping_mall',
])

const STANDARD_WEIGHT_CATEGORIES = new Set([
  'coffee', 'coffee_shop', 'cafe', 'restaurant', 'bar', 'bakery', 'bank',
  'atm', 'gym', 'hardware', 'fast_food', 'pub',
])

export interface OverturePlaceInput {
  id: string
  name: string
  alternates?: string[]
  brand?: string | null
  category: string
  publicCategory?: string
  categories?: string[]
  confidence: number
  hasContact?: boolean
  country: string
  lat: number
  lng: number
  street?: string | null
  locality?: string | null
  region?: string | null
  postcode?: string | null
  source?: string
}

/** Deterministic 63-bit Tier 1 id for an Overture place record. */
export function poiId(overtureId: string): string {
  return streetIdOfKey(`poi|overture|${overtureId}`).toString()
}

/**
 * Compute a 0..1000 POI importance score for memory cut-off gating (#145):
 * confidence (0..500) + category weight (100..300) + brand/contact boost (0..200).
 */
export function poiImportance(input: Pick<OverturePlaceInput, 'confidence' | 'category' | 'publicCategory' | 'brand' | 'hasContact'>): number {
  const conf = Math.max(0, Math.min(1, Number.isFinite(input.confidence) ? input.confidence : 0))
  const confScore = Math.round(conf * 500)
  const cat = (input.publicCategory ?? input.category).toLowerCase()
  const catWeight = HIGH_WEIGHT_CATEGORIES.has(cat)
    ? 300
    : MEDIUM_WEIGHT_CATEGORIES.has(cat)
      ? 220
      : STANDARD_WEIGHT_CATEGORIES.has(cat)
        ? 160
        : 100
  const brandBoost = input.brand?.trim() ? 150 : 0
  const contactBoost = input.hasContact ? 50 : 0
  return Math.min(1000, confScore + catWeight + brandBoost + contactBoost)
}

/** Convert an Overture place row into an engine-neutral Tier 1 `StreetDocument` (`kind: 'poi'`). */
export function toPoiDocument(input: OverturePlaceInput): StreetDocument {
  const name = foldText(input.name)
  const alt = new Set<string>()
  for (const raw of input.alternates ?? []) {
    const f = foldText(raw)
    if (f && f !== name) alt.add(f)
  }
  if (input.brand) {
    const fb = foldText(input.brand)
    if (fb && fb !== name) alt.add(fb)
  }
  const cat = (input.publicCategory ?? input.category).trim().toLowerCase()
  const cats = [...new Set([cat, ...(input.categories ?? []).map(c => c.trim().toLowerCase())].filter(Boolean))]
  const locality = input.locality ? [foldText(input.locality)].filter(Boolean) : []
  const region = input.region ? [foldText(input.region)].filter(Boolean) : []
  const postcodes = input.postcode ? [foldText(input.postcode).replaceAll(' ', '')].filter(Boolean) : []
  const lat = Math.round(input.lat * 1e6) / 1e6
  const lng = Math.round(input.lng * 1e6) / 1e6

  return {
    id: poiId(input.id),
    kind: 'poi',
    name,
    ...(alt.size ? { name_alt: [...alt].sort() } : {}),
    category: cat,
    categories: cats,
    locality,
    ...(region.length ? { region } : {}),
    ...(postcodes.length ? { postcodes } : {}),
    country: input.country.toUpperCase(),
    location: { lat, lng },
    importance: poiImportance(input),
    display: {
      name: input.name.trim(),
      ...(input.street ? { street: input.street.trim() } : {}),
      ...(input.locality ? { locality: input.locality.trim() } : {}),
      ...(input.region ? { region: input.region.trim() } : {}),
      ...(input.postcode ? { postcode: input.postcode.trim() } : {}),
    },
    bbox: [lng, lat, lng, lat],
    addresses: 0,
    source: input.source ?? OVERTURE_PLACES_SOURCE.slug,
  }
}
