/**
 * Points of interest (#145): Overture places as Tier 1 documents of kind `poi`.
 *
 * The Overture places theme (schema v2) is read straight from the release
 * bucket with DuckDB, column by column, for the launch countries. Each kept
 * place becomes one document in the same JSONL format as streets (#34) and
 * places (#29), so the engine imports all of them through one path and
 * `types=poi` on suggest and search finds a business or landmark by name.
 *
 * - Licence: the theme is CDLA Permissive 2.0, with Foursquare's records
 *   under Apache 2.0 and AllThePlaces' under CC0 (licence row S48). Nothing
 *   is share-alike, so documents may sit in the same collection as streets.
 * - Kept: places that are open (or have no status), have a primary name, a
 *   category, and at least `minConfidence` from Overture's conflation, in
 *   a launch country. The country is the place's own address country, or
 *   the country its point falls in when the address has none.
 * - Left out: places whose point is where a geocoder gave up (`misplacedPoisSql`).
 * - Ids are 63-bit hashes of `poi|overture|<GERS id>`, in the same space as
 *   street and place ids. GERS ids are Overture's stable identifiers, so a
 *   place keeps its MapsHQ id across releases while it keeps its GERS id.
 * - Importance (`poiImportance`) blends the category's weight, Overture's
 *   confidence, brand presence and how many sources agree, scaled to at most
 *   `POI_IMPORTANCE_SHARE` of the street and place scale, so a landmark can
 *   outrank a village of the same name and a corner shop never outranks a city.
 * - Release cut-off: documents are sorted by importance and the build keeps
 *   the top `maxDocuments` (the memory budget, docs/benchmarks/poi.md).
 */

import type { BBox } from './CountryBounds'
import type { StreetImportDocument } from './StreetDocument'
import { nameForms } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { publicCategoryOf } from '../Search/Query/CategoryDetector'
import { profileFor } from '../Search/profiles'
import { countryAt } from '../Search/Query/countryAt'
import { normalizeCanadianLine } from './CanadianLines'
import { localityList } from './Clustering'
import { COUNTRY_BOUNDS } from './CountryBounds'
import { IMPORTANCE_MAX } from './Importance'
import { coarsePostcode, compactPostcode, formatPostcode, isPostcode } from './PostcodePatterns'
import { streetIdOfKey } from './StreetKey'

/** The Overture places theme in a release. */
export function overturePlacesPath(release: string): string {
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release))
    throw new Error(`not an Overture release id: ${release}`)
  return `s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*`
}

/** The licence and credit of the places theme (docs/legal/data-licences.md, S48). */
export const POI_DATASET = {
  provider: 'overture',
  licenceRow: 'S48',
  licenseSpdx: 'CDLA-Permissive-2.0',
  licenseName: 'Community Data License Agreement – Permissive, Version 2.0 (Foursquare records: Apache License 2.0; AllThePlaces records: CC0 1.0)',
  licenseUrl: 'https://cdla.dev/permissive-2-0/',
  attribution: 'Places from Overture Maps Foundation (CDLA Permissive 2.0), including data © Foursquare Labs, Inc. (Apache 2.0)',
  url: 'https://docs.overturemaps.org/guides/places/',
} as const

/** The `DataSource` slug of a country's places. */
export function poiSourceSlug(country: string): string {
  return `overture-places-${country.toLowerCase()}`
}

/** The 63-bit Tier 1 id of an Overture place. */
export function poiId(gersId: string): string {
  return streetIdOfKey(`poi|overture|${gersId}`).toString()
}

/**
 * Weight of each top-level category of Overture's taxonomy (the first element
 * of `taxonomy.hierarchy`), 0 to 1: how likely a search box user is to look a
 * place of that kind up by name. Landmarks, nature and transport hubs lead;
 * back-office businesses trail. The thirteen values of the 2026-11-18.0
 * release; a category missing here weighs `DEFAULT_CATEGORY_WEIGHT`.
 */
export const CATEGORY_WEIGHTS: Readonly<Record<string, number>> = {
  cultural_and_historic: 0.9,
  geographic_entities: 0.8,
  arts_and_entertainment: 0.75,
  travel_and_transportation: 0.6,
  lodging: 0.6,
  sports_and_recreation: 0.55,
  education: 0.55,
  community_and_government: 0.5,
  food_and_drink: 0.5,
  health_care: 0.45,
  shopping: 0.4,
  lifestyle_services: 0.25,
  services_and_business: 0.15,
}

/** Weight of a top-level category `CATEGORY_WEIGHTS` does not list (or a place without a taxonomy). */
export const DEFAULT_CATEGORY_WEIGHT = 0.3

/**
 * Categories (`basic_category`) that are more precise than the top level, with
 * their own weight: places people search by name far more (or less) often than
 * the rest of their branch. An airport is a landmark; a parking lot or an ATM
 * is found on the map, not by name.
 */
export const BASIC_CATEGORY_WEIGHTS: Readonly<Record<string, number>> = {
  // Travel: hubs people type the name of.
  airport: 1,
  train_station: 0.95,
  public_transit_facility_or_service: 0.8,
  air_transport_facility_or_service: 0.7,
  rail_facility_or_service: 0.7,
  ferry_service: 0.7,
  gas_station: 0.4,
  ev_charging_station: 0.35,
  parking_garage: 0.3,
  parking: 0.25,
  parking_lot: 0.2,
  automotive_service: 0.2,
  taxi_or_ride_share_service: 0.15,
  // Culture and history.
  museum: 1,
  castle: 1,
  monument: 1,
  fort: 0.95,
  religious_landmark: 0.95,
  historic_site: 0.9,
  lighthouse: 0.9,
  memorial_site: 0.9,
  cemetery: 0.7,
  christian_place_of_worship: 0.7,
  muslim_place_of_worship: 0.7,
  jewish_place_of_worship: 0.7,
  buddhist_place_of_worship: 0.7,
  hindu_place_of_worship: 0.7,
  place_of_worship: 0.7,
  religious_organization: 0.4,
  // Arts, entertainment and sport.
  stadium_arena: 0.95,
  zoo: 0.95,
  aquarium: 0.95,
  amusement_park: 0.9,
  planetarium: 0.9,
  performing_arts_venue: 0.85,
  science_attraction: 0.85,
  theatre_venue: 0.8,
  sculpture_statue: 0.8,
  casino: 0.75,
  sports_complex: 0.7,
  movie_theater: 0.6,
  music_venue: 0.6,
  event_venue: 0.6,
  golf_course: 0.6,
  psychic_advising: 0.15,
  spiritual_advising: 0.15,
  astrological_advising: 0.15,
  // Nature and the built landscape.
  national_park: 1,
  bridge: 0.9,
  mountain: 0.9,
  island: 0.9,
  waterfall: 0.9,
  beach: 0.85,
  lake: 0.85,
  nature_reserve: 0.85,
  garden: 0.8,
  park: 0.75,
  public_plaza: 0.8,
  // Institutions.
  college_university: 0.85,
  hospital: 0.85,
  general_hospital: 0.85,
  emergency_department: 0.8,
  specialty_hospital: 0.75,
  embassy: 0.8,
  courthouse: 0.7,
  civic_center: 0.7,
  library: 0.7,
  community_center: 0.6,
  research_institute: 0.6,
  police_station: 0.6,
  government_office: 0.55,
  high_school: 0.55,
  fire_station: 0.5,
  // Shopping and lodging.
  shopping_mall: 0.85,
  resort: 0.75,
  department_store: 0.7,
  hotel: 0.65,
  farmers_market: 0.6,
  market: 0.6,
  superstore: 0.55,
  warehouse_club_store: 0.55,
  campground: 0.55,
  bank_or_credit_union: 0.4,
  fast_food_restaurant: 0.35,
  atm: 0.1,
}

const W_CATEGORY = 0.4
const W_CONFIDENCE = 0.3
const W_BRAND = 0.15
const W_SOURCES = 0.15
const CAP_SOURCES = 4
/** The share of `IMPORTANCE_MAX` the best point of interest reaches. */
export const POI_IMPORTANCE_SHARE = 0.6

export interface PoiImportanceInput {
  /** The first element of `taxonomy.hierarchy`. */
  top: string
  /** `basic_category`. */
  category: string
  /** Overture's confidence, 0 to 1. */
  confidence: number
  branded: boolean
  /** Number of source records conflated into the place. */
  sources: number
}

/** The category weight `poiImportance` uses. */
export function categoryWeight(top: string, category: string): number {
  return BASIC_CATEGORY_WEIGHTS[category] ?? CATEGORY_WEIGHTS[top] ?? DEFAULT_CATEGORY_WEIGHT
}

/**
 *   poi = POI_IMPORTANCE_SHARE × (0.40 category weight + 0.30 confidence
 *                                 + 0.15 brand + 0.15 L(sources, 4))
 *
 * with `L(x, cap) = ln(1 + min(x, cap)) / ln(1 + cap)`, as in app/Data/Importance.ts.
 * Every term is non-decreasing in its input; the result is an integer.
 */
export function poiImportance(input: PoiImportanceInput): number {
  const confidence = Number.isFinite(input.confidence) ? Math.max(0, Math.min(1, input.confidence)) : 0
  const sources = Number.isFinite(input.sources) && input.sources > 0 ? Math.min(input.sources, CAP_SOURCES) : 0
  const score = W_CATEGORY * categoryWeight(input.top, input.category)
    + W_CONFIDENCE * confidence
    + W_BRAND * (input.branded ? 1 : 0)
    + W_SOURCES * (Math.log1p(sources) / Math.log1p(CAP_SOURCES))
  return Math.max(0, Math.min(IMPORTANCE_MAX, Math.round(POI_IMPORTANCE_SHARE * score * IMPORTANCE_MAX)))
}

/** One row of `poiRowsSql`. */
export interface PoiRow {
  id: string
  name: string
  /** `names.common` values (other languages), in no particular order. */
  alt_names: string[] | null
  brand: string | null
  category: string
  /** `taxonomy.hierarchy`: the place's taxonomy path, top level first. */
  path: string[] | null
  confidence: number
  sources: number
  street_line: string | null
  locality: string | null
  postcode: string | null
  region: string | null
  country: string | null
  lat: number
  lng: number
}

const sqlString = (s: string): string => `'${s.replace(/'/g, '\'\'')}'`

/** A WHERE clause matching places whose point lies in any of the boxes. */
export function boxesFilter(boxes: readonly BBox[]): string {
  if (!boxes.length)
    throw new Error('no boxes')
  return `(${boxes.map(([w, s, e, n]) => `(bbox.xmin BETWEEN ${w} AND ${e} AND bbox.ymin BETWEEN ${s} AND ${n})`).join(' OR ')})`
}

/** A WHERE clause matching places whose point lies in any box of the countries. */
export function boundsFilter(countries: readonly string[]): string {
  const boxes = countries.flatMap(c => COUNTRY_BOUNDS[c.toUpperCase()] ?? [])
  if (!boxes.length)
    throw new Error(`no bounds for ${countries.join(',')}`)
  return boxesFilter(boxes)
}

/**
 * The places of `countries` in `input` (a Parquet path or glob, normally
 * `overturePlacesPath(release)`) that may become documents: open, named,
 * categorized and at least `minConfidence`. Country is decided afterwards
 * (`placeCountry`): the boxes only prune what is read from the bucket.
 */
export function poiRowsSql(input: string, countries: readonly string[], minConfidence: number, bounds?: readonly BBox[]): string {
  if (!(minConfidence >= 0 && minConfidence <= 1))
    throw new Error(`minConfidence must be between 0 and 1: ${minConfidence}`)
  return `SELECT id, names."primary" AS name, map_values(names.common) AS alt_names, brand.names."primary" AS brand,
  basic_category AS category, taxonomy.hierarchy AS path, confidence::DOUBLE AS confidence, len(sources)::INTEGER AS sources,
  addresses[1].freeform AS street_line, addresses[1].locality AS locality, addresses[1].postcode AS postcode,
  addresses[1].region AS region, upper(addresses[1].country) AS country, bbox.ymin::DOUBLE AS lat, bbox.xmin::DOUBLE AS lng
FROM read_parquet(${sqlString(input)}, hive_partitioning = 0)
WHERE ${bounds ? boxesFilter(bounds) : boundsFilter(countries)}
  AND (operating_status IS NULL OR operating_status = 'open')
  AND names."primary" IS NOT NULL AND trim(names."primary") <> ''
  AND basic_category IS NOT NULL
  AND confidence >= ${minConfidence}`
}

/** A point with this many places at it, on as many different streets, is where a geocoder gave up. */
export const LOST_POINT_STREETS = 10
/** A postcode with this many places on such points, half of its own at least, says nothing about any of them. */
export const LOST_POSTCODE_PLACES = 100

/**
 * The rows of `poiRowsSql` with `misplaced`: whether the place's point is not its own (#392).
 *
 * A geocoder that does not find an address answers the middle of the country
 * or the city, or one address for all. Businesses of 254 ZIP codes stand at
 * one point in Kansas (release 2026-12-16.0). So a point where places name
 * `LOST_POINT_STREETS` different streets, and most of them no single one, is
 * none of theirs. Streets are told apart by how they begin, as one mall is
 * written in many ways. A name behind the house number keeps its digits and
 * loses its unit: the hospital at `525 E 68th St # Starr` and `# Mb103` is on
 * one street, as is the one at `4150 V St # 2100`.
 *
 * In that release 36,504 places from all over Germany also carry the town and
 * postcode of Groß-Umstadt, which had 737 a month before. Two thirds share
 * such points. The rest stand alone on a house with their number, and cannot
 * be told from the town's own, so the whole postcode is left out.
 *
 * The rows are read once for each question and once to be answered, and never
 * held: forty million places with their names do not fit a build's memory.
 */
export function misplacedPoisSql(rows: string): string {
  const point = 'round(lat * 100000)::BIGINT AS y, round(lng * 100000)::BIGINT AS x'
  const unit = `'^(.+?)\\s+(?:#|(?:ste|suite|rm|room|fl|floor|unit|apt|bldg|dept)\\b).*$'`
  const behindNumber = `'^\\d+[a-z]?(?:[-/]\\d+[a-z]?)*[ ,]+'`
  return `WITH taken AS NOT MATERIALIZED (SELECT *, ${point} FROM (${rows})),
crowded AS (SELECT y, x FROM taken GROUP BY ALL HAVING count(*) >= ${LOST_POINT_STREETS}),
lines AS MATERIALIZED (SELECT y, x, country, postcode, regexp_replace(strip_accents(lower(trim(street_line))), ${unit}, '\\1') AS line FROM taken JOIN crowded USING (y, x)),
begun AS (
  SELECT y, x, left(CASE WHEN regexp_matches(line, ${behindNumber}) THEN regexp_replace(regexp_replace(line, ${behindNumber}, ''), '[^\\p{L}\\d]+', '', 'g')
    ELSE regexp_replace(line, '[^\\p{L}]+', '', 'g') END, 6) AS street
  FROM lines
),
streets AS (SELECT y, x, street, count(*) AS n FROM begun WHERE length(street) >= 4 GROUP BY ALL),
lost AS MATERIALIZED (SELECT y, x FROM streets GROUP BY ALL HAVING count(*) >= ${LOST_POINT_STREETS} AND max(n) * 2 <= sum(n)),
often AS MATERIALIZED (
  SELECT country, postcode, count(*) AS n FROM lines JOIN lost USING (y, x) WHERE postcode <> '' GROUP BY ALL HAVING count(*) >= ${LOST_POSTCODE_PLACES}
),
lost_postcodes AS MATERIALIZED (
  SELECT country AS cc, postcode AS code FROM taken JOIN often USING (country, postcode) GROUP BY ALL HAVING any_value(often.n) * 2 >= count(*)
)
SELECT taken.* EXCLUDE (y, x), lost.y IS NOT NULL OR code IS NOT NULL AS misplaced
FROM taken LEFT JOIN lost ON lost.y = taken.y AND lost.x = taken.x LEFT JOIN lost_postcodes ON cc = country AND code = postcode`
}

/** The launch country a place belongs to: its address country, else the country its point is in; null outside `wanted`. */
export function placeCountry(row: Pick<PoiRow, 'country' | 'lat' | 'lng'>, wanted: ReadonlySet<string>): string | null {
  const own = row.country && /^[A-Z]{2}$/.test(row.country) ? row.country : countryAt({ lat: row.lat, lng: row.lng })
  return own && wanted.has(own) ? own : null
}

const NUMBER = String.raw`\d{1,6}[a-z]?(?:[-/]\d{1,6}[a-z]?)?(?: ?(?:bis|ter))?`
const NUMBER_FIRST = new RegExp(`^(${NUMBER}),?\\s+(\\S.*)$`, 'i')
const NUMBER_LAST = new RegExp(`^(\\S.*?),?\\s+(${NUMBER})$`, 'i')

/**
 * The house number and street of a one-line address, in the country's order
 * (`10 Downing Street`, `Hauptstraße 12`). The whole line is the street when
 * no number is where the country writes it.
 */
export function splitAddressLine(line: string, country: string): { number: string, street: string } {
  const trimmed = line.replace(/\s+/g, ' ').trim()
  const text = country.toUpperCase() === 'CA' ? normalizeCanadianLine(trimmed) : trimmed
  const profile = profileFor(country)
  const first = profile?.numberPosition !== 'last'
  const match = (first ? NUMBER_FIRST : NUMBER_LAST).exec(text)
  if (!match)
    return { number: '', street: text }
  return first ? { number: match[1]!, street: match[2]!.trim() } : { number: match[2]!, street: match[1]!.trim() }
}

/** Alternate names kept per point of interest. */
export const MAX_POI_ALTERNATES = 8

const FOLDED = /^[a-z0-9]+(?: [a-z0-9]+)*$/
const round6 = (v: number): number => Math.round(v * 1e6) / 1e6

/** The region's display name: the profile's name for a region code, else the source's text. */
function regionName(country: string, raw: string | null): string {
  const value = raw?.trim() ?? ''
  if (!value)
    return ''
  const profile = profileFor(country)
  const code = profile?.regionCodes.get(foldText(value))
  return (code && profile?.regions[code]) || value
}

/** One kept place as a Tier 1 document, or null when its name folds to nothing. */
export function toPoiDocument(row: PoiRow, country: string): StreetImportDocument | null {
  const profile = profileFor(country)
  const forms = nameForms(row.name, profile)
  const name = forms[0] ?? ''
  if (!name)
    return null
  const alternates = new Set<string>(forms.slice(1))
  for (const raw of [row.brand, ...(row.alt_names ?? [])]) {
    if (!raw)
      continue
    for (const f of nameForms(raw, profile)) {
      if (alternates.size >= MAX_POI_ALTERNATES)
        break
      if (f !== name && f.length <= 60 && FOLDED.test(f))
        alternates.add(f)
    }
  }
  const locality = row.locality?.trim() ?? ''
  const region = regionName(country, row.region)
  const postcodes: string[] = []
  const rawPostcode = row.postcode?.trim() ?? ''
  if (rawPostcode) {
    const full = compactPostcode(rawPostcode)
    if (full)
      postcodes.push(full)
    const coarse = coarsePostcode(country, rawPostcode)
    if (coarse && coarse !== full)
      postcodes.push(coarse)
  }
  const { number, street } = row.street_line ? splitAddressLine(row.street_line, country) : { number: '', street: '' }
  const lat = round6(row.lat)
  const lng = round6(row.lng)
  const publicCategory = publicCategoryOf(row.path ?? [], row.category)
  return {
    id: poiId(row.id),
    kind: 'poi',
    name,
    name_alt: [...alternates].filter(a => a !== name).sort(),
    locality: locality ? localityList([locality], profile, locality) : [],
    region: region ? [...new Set([foldText(region)].filter(Boolean))] : [],
    postcodes: [...new Set(postcodes)].sort(),
    country,
    location: [lat, lng],
    bbox: [lng, lat, lng, lat],
    importance: poiImportance({ top: row.path?.[0] ?? '', category: row.category, confidence: row.confidence, branded: !!row.brand, sources: row.sources }),
    n_addr: 0,
    d_name: row.name.trim(),
    ...(number ? { d_number: number } : {}),
    d_street: street,
    d_locality: locality,
    d_region: region,
    d_postcode: rawPostcode && isPostcode(country, rawPostcode) ? formatPostcode(country, rawPostcode) : rawPostcode,
    source: poiSourceSlug(country),
    category: row.category,
    ...(publicCategory ? { categories: [publicCategory] } : {}),
  }
}
