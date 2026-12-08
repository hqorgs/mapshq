/**
 * Benchmark B1 (#5): resident Typesense memory per Tier 1 street document.
 *
 * Street documents are built from Overture with the provisional fold from B0
 * (the real normalizer is #31), imported into a local Typesense with the Tier 1
 * schema from ADR 0004, and memory is read from `/metrics.json` after each
 * quarter of the sample. The slope (bytes per document) is extrapolated to the
 * B0 count.
 */
import { foldSql, overturePath } from './streets'

export interface Sample { id: string, label: string, where: string }

export const SAMPLES: Sample[] = [
  { id: 'fr', label: 'France (national register, clean)', where: `country = 'FR'` },
  // Samples must be large: below a few hundred thousand documents the allocator's
  // first-import overhead dominates and the slope is meaningless (first B1 run:
  // Massachusetts and North Rhine-Westphalia, 120k and 195k documents, read as
  // 700 to 1,100 bytes per document from a single 150 MB step).
  { id: 'us-ca', label: 'California (13.7M addresses, 2.4M with units)', where: `country = 'US' AND address_levels[1].value = 'CA'` },
  { id: 'de', label: 'Germany (compound street names, 15 Länder)', where: `country = 'DE'` },
]

/** The B0 Tier 1 estimate this benchmark extrapolates to (docs/benchmarks/b0.md, upper bound). */
export const B0_STREET_DOCUMENTS = 20_250_266

export type Variant = 'full' | 'no-name-alt' | 'no-geopoint' | 'coarse-cell' | 'no-postcodes' | 'with-hn-range'
export const VARIANTS: Variant[] = ['full', 'no-name-alt', 'no-geopoint', 'coarse-cell', 'no-postcodes', 'with-hn-range']

interface Field { name: string, type: string, optional?: boolean, index?: boolean, facet?: boolean, sort?: boolean }

/** The Tier 1 `streets` collection schema (ADR 0004), with the variants B1 measures. */
export function streetsSchema(name: string, variant: Variant = 'full'): Record<string, unknown> {
  const fields: Field[] = [
    { name: 'name', type: 'string' },
    { name: 'name_alt', type: 'string[]', optional: true },
    { name: 'locality', type: 'string[]' },
    { name: 'region', type: 'string[]', optional: true },
    { name: 'postcodes', type: 'string[]', optional: true },
    { name: 'country', type: 'string', facet: false },
    { name: 'location', type: 'geopoint' },
    { name: 'importance', type: 'int32' },
    { name: 'd_street', type: 'string', index: false, optional: true },
    { name: 'd_locality', type: 'string', index: false, optional: true },
    { name: 'd_region', type: 'string', index: false, optional: true },
    { name: 'd_postcode', type: 'string', index: false, optional: true },
    { name: 'n_addr', type: 'int32', index: false, optional: true },
  ]
  let chosen = fields
  if (variant === 'no-name-alt') chosen = fields.filter(f => f.name !== 'name_alt')
  if (variant === 'no-geopoint') chosen = fields.filter(f => f.name !== 'location')
  if (variant === 'coarse-cell') {
    chosen = [
      ...fields.filter(f => f.name !== 'location'),
      { name: 'cell', type: 'int32', optional: true },
      { name: 'lat', type: 'float', index: false, optional: true },
      { name: 'lng', type: 'float', index: false, optional: true },
    ]
  }
  if (variant === 'no-postcodes') chosen = fields.filter(f => f.name !== 'postcodes')
  if (variant === 'with-hn-range') chosen = [...fields, { name: 'hn_min', type: 'int32', optional: true }, { name: 'hn_max', type: 'int32', optional: true }]
  return { name, fields: chosen, token_separators: ['-', '/', '\'', '.', ','], symbols_to_index: [], default_sorting_field: 'importance' }
}

/** Per-address control documents: one document per address point. */
export function addressSchema(name: string): Record<string, unknown> {
  return {
    name,
    fields: [
      { name: 'number', type: 'string' },
      { name: 'street', type: 'string' },
      { name: 'locality', type: 'string' },
      { name: 'postcode', type: 'string', optional: true },
      { name: 'country', type: 'string', facet: false },
      { name: 'location', type: 'geopoint' },
    ],
    token_separators: ['-', '/', '\'', '.', ','],
  }
}

const locality = foldSql(`coalesce(postal_city, address_levels[len(address_levels)].value, '')`)
const region = foldSql(`coalesce(address_levels[1].value, '')`)

/**
 * One JSON document per street key. Compound German names get a split
 * alternative (`hauptstrasse` → `haupt str`), standing in for what #31 will
 * produce, so `name_alt` is realistically populated.
 */
export function streetDocsSql(release: string, sample: Sample): string {
  return `
WITH a AS (
  SELECT
    ${foldSql('street')} AS name, ${locality} AS locality, ${region} AS region,
    country, replace(postcode, ' ', '') AS postcode, street, postal_city, address_levels,
    bbox.ymin AS lat, bbox.xmin AS lng, try_cast(regexp_extract(number, '^(\\d+)', 1) AS integer) AS hn
  FROM read_parquet('${overturePath(release)}')
  WHERE ${sample.where} AND street IS NOT NULL AND street <> ''
)
SELECT
  cast(hash(country || '|' || region || '|' || locality || '|' || name) AS varchar) AS id,
  name,
  CASE WHEN regexp_matches(name, '(strasse|straße|weg|platz|allee|gasse|ring)$') THEN [regexp_replace(name, '(strasse|straße)$', ' str')] ELSE [] END AS name_alt,
  [locality] AS locality,
  [region] AS region,
  list_distinct(list(postcode) FILTER (WHERE postcode IS NOT NULL))[1:5] AS postcodes,
  country,
  [avg(lat), avg(lng)] AS location,
  cast(count(*) AS integer) AS importance,
  any_value(street) AS d_street,
  any_value(coalesce(postal_city, address_levels[len(address_levels)].value)) AS d_locality,
  any_value(address_levels[1].value) AS d_region,
  any_value(postcode) AS d_postcode,
  cast(count(*) AS integer) AS n_addr,
  min(hn) AS hn_min,
  max(hn) AS hn_max
FROM a
GROUP BY country, region, locality, name`
}

/** One document per address point for a single French département (the control run). */
export function addressDocsSql(release: string, departement: string): string {
  return `
SELECT
  cast(row_number() OVER () AS varchar) AS id,
  number, ${foldSql('street')} AS street, ${locality} AS locality, replace(postcode, ' ', '') AS postcode, country,
  [bbox.ymin, bbox.xmin] AS location
FROM read_parquet('${overturePath(release)}')
WHERE country = 'FR' AND postcode LIKE '${departement.replace(/\D/g, '')}%' AND street IS NOT NULL AND number IS NOT NULL`
}

export interface Reading { documents: number, activeBytes: number }

/**
 * Marginal bytes per document: least-squares slope over the readings taken
 * after documents exist. The empty-engine reading is excluded because the
 * first import allocates a fixed block (arenas, index structures) that is not
 * per-document cost; `interceptBytes` is that fixed overhead.
 */
export function slope(all: Reading[]): { bytesPerDoc: number, interceptBytes: number } {
  const readings = all.filter(r => r.documents > 0)
  const n = readings.length
  if (n < 2) throw new Error('Need at least two readings to fit a slope')
  const mx = readings.reduce((s, r) => s + r.documents, 0) / n
  const my = readings.reduce((s, r) => s + r.activeBytes, 0) / n
  const num = readings.reduce((s, r) => s + (r.documents - mx) * (r.activeBytes - my), 0)
  const den = readings.reduce((s, r) => s + (r.documents - mx) ** 2, 0)
  const bytesPerDoc = num / den
  return { bytesPerDoc, interceptBytes: my - bytesPerDoc * mx }
}

/** The gate from #3: at most 7.5 GB passes; 7.5 to 10 GB needs levers; above 10 GB reopens the engine choice. */
export function verdict(totalBytes: number): 'pass' | 'levers' | 'fail' {
  const gb = totalBytes / 1e9
  return gb <= 7.5 ? 'pass' : gb <= 10 ? 'levers' : 'fail'
}
