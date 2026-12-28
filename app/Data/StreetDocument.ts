/**
 * The Tier 1 street document as it is written to `streets-<shard>.jsonl.zst`
 * (#34) and imported into the search engine's `streets` collection (#45,
 * ADR 0001). One JSON object per line.
 *
 * Searchable text (`name`, `name_alt`, `locality`, `region`, `postcodes`)
 * is folded by the shared normalizer (#31); `d_*` fields are display text
 * as the source wrote it, stored but not indexed. `toSearchDocument` turns
 * a line into the engine-neutral `StreetDocument` of app/Search/StreetIndex.ts.
 */

import type { StreetDocument as SearchDocument, StreetKind } from '../Search/StreetIndex'
import { STREET_KINDS } from '../Search/StreetIndex'

export interface StreetImportDocument {
  /** Street id (63-bit, app/Data/StreetKey.ts) as a decimal string; also the Tier 2 key. */
  id: string
  /** `street` when absent; `place` for a locality (#29, app/Data/Places.ts); `district`, `region` or `country` for a division (#29, app/Data/Divisions.ts); `postcode` for a postcode area (#30, app/Data/Postcodes.ts); `poi` for a point of interest (#145, app/Data/Pois.ts). */
  kind?: StreetKind
  name: string
  name_alt: string[]
  /** Postal city, municipality, district: folded, distinct. */
  locality: string[]
  region: string[]
  /** Full postcodes plus their coarse prefixes (#30), compact and folded. */
  postcodes: string[]
  /** ISO 3166-1 alpha-2, upper case. */
  country: string
  /** `[lat, lng]`, the engine's geopoint order. */
  location: [number, number]
  /** `[minLng, minLat, maxLng, maxLat]`. */
  bbox: [number, number, number, number]
  importance: number
  n_addr: number
  d_street: string
  d_locality: string
  d_region: string
  /** The district of a place that shares its name and region with another (#377), or a street's barangay/sub-locality (#406). */
  d_district?: string
  d_postcode: string
  /** Display names of the localities a postcode area covers, most addresses first (#156); postcode documents only. */
  d_localities?: string[]
  /** Per-language display names for bilingual regions (#149), stored unindexed. */
  d_names?: Record<string, { street?: string, locality?: string }>
  /** `DataSource` slug behind most of the street's addresses: the credit of a street-level result (#44). */
  source: string
  /** A point of interest's category (#145), Overture's `basic_category`; indexed for filtering, never searched as text. */
  category?: string
  /** A point of interest's public categories (#151, `resources/search/categories.json`): what `categories=` and category search filter on. */
  categories?: string[]
  /** A point of interest's name as the source wrote it (#145). */
  d_name?: string
  /** The house number of a point of interest's address (#145), split from the source's address line. */
  d_number?: string
}

const FOLDED = /^[a-z0-9]+(?: [a-z0-9]+)*$/

/** Problems with one parsed line; empty when it is a valid document. */
export function streetDocumentProblems(doc: unknown): string[] {
  const p: string[] = []
  if (typeof doc !== 'object' || doc === null) return ['not an object']
  const d = doc as Record<string, unknown>
  const str = (k: string, folded = false, allowEmpty = false): void => {
    const v = d[k]
    if (typeof v !== 'string') p.push(`${k} is not a string`)
    else if (!allowEmpty && v === '') p.push(`${k} is empty`)
    else if (folded && v !== '' && !FOLDED.test(v)) p.push(`${k} is not folded: ${JSON.stringify(v)}`)
  }
  const list = (k: string, folded: boolean): void => {
    const v = d[k]
    if (!Array.isArray(v)) { p.push(`${k} is not an array`); return }
    for (const item of v) {
      if (typeof item !== 'string' || item === '' || (folded && !FOLDED.test(item))) p.push(`${k} has a bad entry: ${JSON.stringify(item)}`)
    }
    if (new Set(v).size !== v.length) p.push(`${k} has duplicates`)
  }
  if (typeof d.id !== 'string' || !/^[1-9]\d{0,18}$/.test(d.id) || BigInt(d.id) >= 1n << 63n) p.push('id is not a 63-bit decimal string')
  str('name', true)
  list('name_alt', true)
  list('locality', true)
  list('region', true)
  list('postcodes', true)
  if (typeof d.country !== 'string' || !/^[A-Z]{2}$/.test(d.country)) p.push('country is not an upper-case ISO code')
  const loc = d.location
  if (!Array.isArray(loc) || loc.length !== 2 || typeof loc[0] !== 'number' || typeof loc[1] !== 'number' || Math.abs(loc[0]) > 90 || Math.abs(loc[1]) > 180) p.push('location is not [lat, lng]')
  const bbox = d.bbox
  if (!Array.isArray(bbox) || bbox.length !== 4 || bbox.some(v => typeof v !== 'number') || (bbox[0] as number) > (bbox[2] as number) || (bbox[1] as number) > (bbox[3] as number)) p.push('bbox is not [minLng, minLat, maxLng, maxLat]')
  if (!Number.isInteger(d.importance) || (d.importance as number) < 0 || (d.importance as number) > 2 ** 31 - 1) p.push('importance is not a non-negative int32')
  if (!Number.isInteger(d.n_addr) || (d.n_addr as number) < 0) p.push('n_addr is not a non-negative integer')
  // A point of interest may have no street address; every other document names its street or place.
  str('d_street', false, d.kind === 'poi')
  str('d_locality', false, true)
  str('d_region', false, true)
  str('d_postcode', false, true)
  str('source')
  if (d.d_district !== undefined && ((d.kind !== undefined && d.kind !== 'street' && d.kind !== 'place') || typeof d.d_district !== 'string' || d.d_district === '')) p.push('d_district is not the name of a place\'s or street\'s district')
  if (d.d_localities !== undefined && (!Array.isArray(d.d_localities) || d.d_localities.some(v => typeof v !== 'string' || v === ''))) p.push('d_localities is not a list of names')
  if (d.d_names !== undefined) {
    if (typeof d.d_names !== 'object' || d.d_names === null || Array.isArray(d.d_names)) {
      p.push('d_names is not an object')
    }
    else {
      for (const [lang, entry] of Object.entries(d.d_names as Record<string, unknown>)) {
        if (!/^[a-z]{2,3}$/.test(lang) || typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
          p.push(`d_names.${lang} is invalid`)
        }
        else {
          const e = entry as Record<string, unknown>
          if (e.street !== undefined && (typeof e.street !== 'string' || !e.street)) p.push(`d_names.${lang}.street is invalid`)
          if (e.locality !== undefined && (typeof e.locality !== 'string' || !e.locality)) p.push(`d_names.${lang}.locality is invalid`)
        }
      }
    }
  }
  if (d.kind !== undefined && !(STREET_KINDS as readonly unknown[]).includes(d.kind)) p.push(`kind is not one of ${STREET_KINDS.join(', ')}`)
  if (d.kind === 'poi') {
    if (typeof d.category !== 'string' || !/^[a-z0-9_]+$/.test(d.category)) p.push('category is not a category key')
    if (typeof d.d_name !== 'string' || d.d_name === '') p.push('d_name is empty')
    if (d.categories !== undefined && (!Array.isArray(d.categories) || !d.categories.every(c => typeof c === 'string' && /^[a-z0-9_]+$/.test(c)))) p.push('categories are not category keys')
  }
  else if (d.category !== undefined || d.categories !== undefined || d.d_name !== undefined) {
    p.push('category, categories and d_name are for points of interest only')
  }
  if (d.d_number !== undefined && (typeof d.d_number !== 'string' || d.d_number === '')) p.push('d_number is empty')
  return p
}

export function isStreetDocument(doc: unknown): doc is StreetImportDocument {
  return streetDocumentProblems(doc).length === 0
}

/** The engine-neutral document (app/Search/StreetIndex.ts) for an import line. */
export function toSearchDocument(doc: StreetImportDocument): SearchDocument {
  return {
    id: doc.id,
    kind: doc.kind ?? 'street',
    name: doc.name,
    name_alt: doc.name_alt,
    locality: doc.locality,
    region: doc.region,
    postcodes: doc.postcodes,
    country: doc.country,
    location: { lat: doc.location[0], lng: doc.location[1] },
    importance: doc.importance,
    display: {
      ...(doc.d_name ? { name: doc.d_name } : {}),
      ...(doc.d_number ? { number: doc.d_number } : {}),
      street: doc.d_street,
      locality: doc.d_locality,
      region: doc.d_region,
      ...(doc.d_district ? { district: doc.d_district } : {}),
      postcode: doc.d_postcode,
      ...(doc.d_localities?.length ? { localities: doc.d_localities } : {}),
      ...(doc.d_names && Object.keys(doc.d_names).length ? { names: doc.d_names } : {}),
    },
    bbox: doc.bbox,
    addresses: doc.n_addr,
    source: doc.source,
    ...(doc.category ? { category: doc.category } : {}),
    ...(doc.categories?.length ? { categories: doc.categories } : {}),
  }
}
