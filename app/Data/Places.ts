/**
 * Places and localities (#29): GeoNames populated places as Tier 1 documents.
 *
 * GeoNames `citiesN` tables (CC BY 4.0) are read with the ts-maps parser and
 * kept for the launch countries, with the villages of each country's own table
 * (`withVillages`, #356). Each place becomes one document of kind
 * `place` in the same JSONL format as the street documents (#34), so the
 * engine imports both through one path and suggest answers "paris" or
 * "bruxelles" with the place itself.
 *
 * - Ids are 63-bit hashes of `place|geonames|<id>`, in the same space as
 *   street ids and stable across releases.
 * - `name_alt` keeps the names that fold to Latin script, those in the
 *   country's languages and English first, so bilingual places (Bruxelles /
 *   Brussel, Biel / Bienne) answer to both; capped, since a capital can have
 *   hundreds of names in other scripts.
 * - Importance comes from population and the GeoNames feature code
 *   (capital, seat of a division, other place) through `placeImportance`.
 */

import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { CountryProfile } from '../Search/CountryProfile'
import type { County } from './CountyNames'
import type { AdminLevel } from './Importance'
import type { PlaceNames } from './PlaceNames'
import type { StreetImportDocument } from './StreetDocument'
import { placeNameForms } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { haversineMeters } from '../Search/StreetIndex'
import { placeImportance } from './Importance'
import { attachPlaceLanguageNames } from './Multilingual'
import { tellApart } from './SameNames'
import { streetIdOfKey } from './StreetKey'
import { homeCountry, partNames, PARTS } from './Territories'

/** Alternate names kept per place. */
export const MAX_ALTERNATES = 12

const FOLDED = /^[a-z0-9]+(?: [a-z0-9]+)*$/

/** The 63-bit Tier 1 id of a GeoNames place. */
export function placeId(geonameId: number): string {
  return streetIdOfKey(`place|geonames|${geonameId}`).toString()
}

/** The admin level a place weighs as, from its feature code and population. */
export function placeLevel(feature: string, population: number): AdminLevel {
  if (feature === 'PPLC' || feature === 'PPLA' || population >= 100_000) return 'city'
  if (/^PPLA[2-4]$/.test(feature) || population >= 10_000) return 'town'
  return 'village'
}

/** What a seat of a municipality counts as where GeoNames has no population for it: one in ten of them. */
const PEOPLE_OF_A_SEAT = 1_000

/** The people a place weighs by. Foúrnoi, seat of its island, must not come after a village of 369 that once had its name. */
export function peopleOf({ feature, population }: Pick<GeoNamesPlace, 'feature' | 'population'>): number {
  return population || (/^PPL(?:C|A[23]?)$/.test(feature) ? PEOPLE_OF_A_SEAT : 0)
}

/** Every folded alternate name in Latin script, distinct from the name, shortest first. */
export function foldedAlternates(place: Pick<GeoNamesPlace, 'name' | 'ascii' | 'alternates'>): string[] {
  const name = foldText(place.name)
  const out = new Set<string>()
  for (const raw of [place.ascii, ...place.alternates]) {
    const f = foldText(raw)
    if (f && f !== name && f.length <= 40 && FOLDED.test(f)) out.add(f)
  }
  return [...out].sort((a, b) => a.length - b.length || a.localeCompare(b))
}

/**
 * The alternate names a place document keeps, at most `MAX_ALTERNATES`: those
 * known to be in its languages first (`names`, app/Data/PlaceNames.ts), then
 * the shortest of the rest.
 */
export function placeAlternates(place: Pick<GeoNamesPlace, 'name' | 'ascii' | 'alternates'>, names: readonly string[] = []): string[] {
  const own = foldText(place.name)
  const known = names.map(name => foldText(name)).filter(f => f && f !== own && FOLDED.test(f))
  return [...new Set([...known, ...foldedAlternates(place)])].slice(0, MAX_ALTERNATES)
}

/**
 * The place under its country's own name for it, where GeoNames has it under
 * that of another of the country's languages: Sion is `Sitten` there, as the
 * tenth of its people who speak German call it (#460). An English name stays.
 */
function underItsOwnName(place: GeoNamesPlace, names: PlaceNames | undefined, profile: CountryProfile | undefined): GeoNamesPlace {
  const given = foldText(place.name)
  const own = profile?.townNames.get(given)
  if (!own || !names)
    return place
  const languages = Object.entries(names.display).filter(([, name]) => foldText(name) === given).map(([language]) => language)
  if (!languages.length || languages.includes('en'))
    return place
  const shown = Object.values(names.display).find(name => foldText(name) === own)
  return shown ? { ...place, name: shown, alternates: [place.name, ...place.alternates] } : place
}

/** One place as a Tier 1 document. `region` is the display name of its first-level division, `county` its second where that one is written. */
export function toPlaceDocument(
  listed: GeoNamesPlace,
  region: string | undefined,
  source: string,
  names?: PlaceNames,
  county?: County,
): StreetImportDocument {
  // The canonical form the query side searches for (`saint etienne` as `st etienne`), with the rest as alternates.
  const profile = profileFor(listed.country)
  const place = underItsOwnName(listed, names, profile)
  const forms = placeNameForms(place.name, profile)
  const name = forms[0] ?? foldText(place.name)
  const lat = Math.round(place.lat * 1e6) / 1e6
  const lng = Math.round(place.lng * 1e6) / 1e6
  const regionFolded = region ? foldText(region) : ''
  // Dublin stays `Dublin, Leinster`, not `Dublin, Dublin`.
  const shown = county?.shown && foldText(county.shown) !== foldText(place.name) ? county.shown : region
  const doc: StreetImportDocument = {
    id: placeId(place.id),
    kind: 'place',
    name,
    name_alt: [...new Set([...forms.slice(1), ...placeAlternates(place, names?.names)])].filter(a => a !== name),
    locality: forms.length ? forms : [name],
    region: [...new Set([...(regionFolded ? [regionFolded] : []), ...(county?.names ?? [])])],
    postcodes: [],
    country: place.country,
    location: [lat, lng],
    bbox: [lng, lat, lng, lat],
    importance: placeImportance({ population: peopleOf(place), level: placeLevel(place.feature, place.population) }),
    n_addr: 0,
    d_street: place.name,
    d_locality: place.name,
    d_region: shown ?? '',
    d_postcode: '',
    source,
  }
  return attachPlaceLanguageNames(doc, names?.display, profile)
}

/** The languages whose names a country's places keep: its own and English. */
export function placeLanguages(country: string): string[] {
  return [...new Set([...(profileFor(homeCountry(country))?.languages ?? []), 'en'])]
}

/** The populated places of `countries` with their overseas parts (`['*']` for every country). */
export function placesOf(places: readonly GeoNamesPlace[], countries: readonly string[]): GeoNamesPlace[] {
  const wanted = new Set(countries.map(c => c.toUpperCase()))
  return places.filter(p => (wanted.has('*') || wanted.has(homeCountry(p.country))) && /^[A-Z]{2}$/.test(p.country) && /^PPL/.test(p.feature))
}

/** Two records of one name nearer than this are one place. */
const SAME_PLACE_M = 3_000

/**
 * `known` with the places of `more` it lacks (#356). GeoNames has some villages
 * twice, a kilometre or two apart: the one in `known` stays, else the larger,
 * else the older record.
 */
export function withVillages(known: readonly GeoNamesPlace[], more: readonly GeoNamesPlace[]): GeoNamesPlace[] {
  const ids = new Set(known.map(place => place.id))
  const byName = new Map<string, GeoNamesPlace[]>()
  const keyOf = (place: GeoNamesPlace): string => `${place.country}|${foldText(place.name)}`
  const remember = (key: string, place: GeoNamesPlace): void => {
    const list = byName.get(key)
    if (list) list.push(place)
    else byName.set(key, [place])
  }
  for (const place of known) remember(keyOf(place), place)
  const out = [...known]
  for (const place of [...more].sort((a, b) => b.population - a.population || a.id - b.id)) {
    if (ids.has(place.id))
      continue
    ids.add(place.id)
    const key = keyOf(place)
    if (byName.get(key)?.some(other => haversineMeters(other, place) < SAME_PLACE_M))
      continue
    remember(key, place)
    out.push(place)
  }
  return out
}

/** In id order, as every Tier 1 file is written. */
export function sortById<T extends { id: string }>(documents: T[]): T[] {
  return documents.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0))
}

export interface PlacesResult {
  documents: StreetImportDocument[]
  /** Places kept per country. */
  counts: Record<string, number>
  /** Approved DataSource slug used for each country's places. */
  sourcesByCountry: Record<string, string>
  /** Places shown with their district, since another has the same name and region (#377). */
  toldApart: number
}

/**
 * Place documents for `countries` from GeoNames tables. Pass `['*']` to include
 * every country in GeoNames whose `sourceFor` resolves to an approved source.
 * `sourceFor` names the `DataSource` slug of a country's GeoNames source, or
 * undefined when that source may not be ingested (the country is then left out).
 */
export function placeDocuments(
  places: readonly GeoNamesPlace[],
  admin1: ReadonlyMap<string, string>,
  countries: readonly string[],
  sourceFor: (country: string) => string | undefined,
  names?: ReadonlyMap<number, PlaceNames>,
  countyOf: (place: GeoNamesPlace) => County | undefined = () => undefined,
  districtOf: (place: GeoNamesPlace) => string | undefined = () => undefined,
): PlacesResult {
  const documents: StreetImportDocument[] = []
  const counts: Record<string, number> = {}
  const sourcesByCountry: Record<string, string> = {}
  const seen = new Set<string>()
  const districts = new Map<string, string>()
  for (const place of placesOf(places, countries)) {
    const source = sourceFor(place.country)
    if (!source) continue
    // Saint-Denis de la Réunion is found where its streets are, in France (#419).
    const part = PARTS[place.country]
    const doc = part
      ? toPlaceDocument({ ...place, country: part.country }, part.name, source, names?.get(place.id), { names: partNames(part).slice(1) })
      : toPlaceDocument(place, admin1.get(`${place.country}.${place.admin1}`), source, names?.get(place.id), countyOf(place))
    if (!doc.name || seen.has(doc.id)) continue
    seen.add(doc.id)
    documents.push(doc)
    let phBarangay = false
    const district = districtOf(place)
    if (district) {
      // Philippine barangays and sub-city places belong to an ADM3 city or municipality
      // (`Poblacion` in Makati, `Apas` in Cebu City): index that municipality on the place so
      // `brgy poblacion makati` and `brgy apas cebu city` find the barangay directly (#406).
      // Major cities (`PPLC`/`PPLA`/`PPLA2`) and places sharing their ADM3 city name
      // (`Manila` / `Santa Cruz`, `Makati City` / `Makati`, `Davao` / `Davao City`, `Baguio` / `Baguio City`)
      // must keep a clean `City, Province` display without a redundant or sub-city district.
      if (doc.country === 'PH') {
        const barePh = (value: string): string => foldText(value.replace(/\s*\([^)]*\)/g, '')).replace(/ city$/, '').trim()
        const localityFolded = foldText(doc.d_locality)
        const regionFolded = foldText(doc.d_region)
        const districtFolded = foldText(district)
        const bareDistrict = barePh(district)
        const bareLocality = barePh(doc.d_locality)
        const isTopCity = /^PPL(?:C|A2?)$/.test(place.feature)
        const sameCity = !bareDistrict
          || bareDistrict === bareLocality
          || doc.name_alt.includes(districtFolded)
          || doc.name_alt.includes(bareDistrict)
        if (sameCity) {
          for (const alias of [districtFolded, bareDistrict]) {
            if (alias && alias !== doc.name && alias !== localityFolded && !doc.name_alt.includes(alias))
              doc.name_alt.push(alias)
          }
        }
        else if (!isTopCity && districtFolded) {
          phBarangay = true
          districts.set(doc.id, district)
          if (districtFolded !== regionFolded)
            doc.d_district = district
          const phProfile = profileFor('PH')
          const aliases = phProfile
            ? [...phProfile.townNames.entries()]
                .filter(([, target]) => target === districtFolded || target === bareDistrict)
                .map(([alias]) => alias)
            : []
          const extra = [districtFolded, ...(bareDistrict && bareDistrict !== districtFolded ? [bareDistrict] : []), ...aliases]
          doc.locality = [...new Set([...doc.locality, ...extra])]
          doc.region = [...new Set([...doc.region, ...extra])]
        }
      }
      else {
        districts.set(doc.id, district)
      }
    }
    if (doc.country === 'PH') {
      const alts = new Set(doc.name_alt)
      if (doc.name.startsWith('brgy ')) {
        const bare = doc.name.slice(5).trim()
        if (bare && bare !== doc.name) alts.add(bare)
      }
      else if ((place.feature === 'PPLX' || phBarangay) && doc.name && !/^PPL(?:C|A2?)$/.test(place.feature)) {
        alts.add(`brgy ${doc.name}`)
      }
      doc.name_alt = [...alts].filter(a => a !== doc.name)
    }
    counts[doc.country] = (counts[doc.country] ?? 0) + 1
    sourcesByCountry[doc.country] = source
  }
  const toldApart = tellApart(documents, id => districts.get(id))
  sortById(documents)
  return { documents, counts, sourcesByCountry, toldApart }
}
