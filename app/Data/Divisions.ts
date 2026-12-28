/**
 * Countries, regions and districts (#29) as Tier 1 documents, from GeoNames
 * (CC BY 4.0) alone: Overture's divisions are ODbL and stay out of search
 * (licence rows S28, S42).
 *
 * GeoNames names a first- and second-level division but gives it no
 * population, extent or point, so those come from the populated places in it:
 * the sum of their populations, the box around them, and their
 * population-weighted middle, which lies where people live. A country's
 * population is the country table's.
 *
 * A division often shares its name with its city. One that is hardly more
 * than that city (Berlin, Wien, Paris) is left out: the city answers for it.
 * One that is more (New York, Los Angeles County) stays, just below the city.
 */

import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { AdminLevel } from './Importance'
import type { PlaceNames } from './PlaceNames'
import type { StreetImportDocument } from './StreetDocument'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { placeImportance } from './Importance'
import { toPlaceDocument } from './Places'
import { homeCountry, PARTS } from './Territories'

export const ADMIN2_URL = 'https://download.geonames.org/export/dump/admin2Codes.txt'

export type DivisionKind = 'country' | 'region' | 'district'

/** A division's city holds at least this share of its people when the two are one place to a searcher. */
export const SAME_AS_CITY = 0.5

export interface Division {
  kind: DivisionKind
  /** GeoNames' code: `US`, `US.CA`, `US.CA.037`. */
  code: string
  /** The GeoNames id, in the same space as the places'. */
  id: number
  name: string
  ascii: string
  country: string
  /** A country's own population; a region's or district's comes from its places. */
  population?: number
}

/** GeoNames' second-level division names, downloaded once into `cacheDir`. */
export async function downloadAdmin2(cacheDir: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const file = join(cacheDir, 'admin2Codes.txt')
  if (!existsSync(file)) {
    mkdirSync(cacheDir, { recursive: true })
    const response = await fetchImpl(ADMIN2_URL)
    if (!response.ok)
      throw new Error(`GeoNames districts: download answered ${response.status}`)
    // Two countries' jobs can fetch at once: a half-written file must never be read.
    const partial = `${file}.${process.pid}.part`
    await Bun.write(partial, response)
    renameSync(partial, file)
  }
  return Bun.file(file).text()
}

/** `admin1CodesASCII.txt` or `admin2Codes.txt`: code, name, ASCII name, GeoNames id. */
export function parseDivisions(text: string, kind: 'region' | 'district'): Division[] {
  const out: Division[] = []
  for (const line of text.split('\n')) {
    const [code, name, ascii, id] = line.trimEnd().split('\t')
    const country = code?.split('.')[0]
    if (!code || !name || !Number(id) || !/^[A-Z]{2}$/.test(country ?? ''))
      continue
    out.push({ kind, code, id: Number(id), name, ascii: ascii || name, country: country! })
  }
  return out
}

/** `countryInfo.txt`: code, name, population and GeoNames id. */
export function parseCountries(text: string): Division[] {
  const out: Division[] = []
  for (const line of text.split('\n')) {
    if (line.startsWith('#'))
      continue
    const f = line.split('\t')
    if (/^[A-Z]{2}$/.test(f[0] ?? '') && f[4] && Number(f[16]))
      out.push({ kind: 'country', code: f[0]!, id: Number(f[16]), name: f[4], ascii: f[4], country: f[0]!, population: Number(f[7]) || 0 })
  }
  return out
}

/** Each place's second-level division (`US.CA.037`), which the ts-maps parser leaves out, by GeoNames id. */
export function parsePlaceDistricts(cities: string): Map<number, string> {
  const out = new Map<number, string>()
  for (const line of cities.split('\n')) {
    const f = line.split('\t')
    if (f[8] && f[10] && f[11])
      out.set(Number(f[0]), `${f[8]}.${f[10]}.${f[11]}`)
  }
  return out
}

/**
 * The places whose people are not counted in another one: a section of a city
 * (`PPLX`) and a numbered arrondissement, which GeoNames lists as a town of its
 * own (`Paris 15 Vaugirard`), are counted in the city.
 */
function wholePlaces(places: readonly GeoNamesPlace[]): GeoNamesPlace[] {
  const names = new Set(places.map(p => p.name))
  return places.filter((p) => {
    const city = /^(.+?) \d+(?: |$)/.exec(p.name)?.[1]
    return p.feature !== 'PPLX' && !(city && names.has(city))
  })
}

interface Extent {
  people: number
  bbox: [number, number, number, number]
  location: [number, number]
  /** Its whole places, the largest first. */
  whole: GeoNamesPlace[]
}

const round = (v: number): number => Math.round(v * 1e6) / 1e6

function extentOf(places: readonly GeoNamesPlace[]): Extent {
  let people = 0
  let weight = 0
  let lat = 0
  let lng = 0
  const bbox: Extent['bbox'] = [180, 90, -180, -90]
  const whole = wholePlaces(places).sort((a, b) => b.population - a.population)
  const counted = new Set(whole)
  for (const p of places) {
    const own = counted.has(p) ? p.population : 0
    people += own
    // A hamlet without a count still pulls a little, so a division of only such places has a middle.
    weight += own + 1
    lat += p.lat * (own + 1)
    lng += p.lng * (own + 1)
    bbox[0] = Math.min(bbox[0], p.lng)
    bbox[1] = Math.min(bbox[1], p.lat)
    bbox[2] = Math.max(bbox[2], p.lng)
    bbox[3] = Math.max(bbox[3], p.lat)
  }
  return { people, bbox: bbox.map(round) as Extent['bbox'], location: [round(lat / weight), round(lng / weight)], whole }
}

const LEVEL: Record<DivisionKind, AdminLevel> = { country: 'country', region: 'region', district: 'district' }

/** The names a division or place goes by, folded; a German city-county is written `München, Landeshauptstadt`. */
const namesOf = (name: string, names: PlaceNames | undefined): Set<string> => new Set([name, name.split(',')[0]!, ...(names?.names ?? [])].map(n => foldText(n)).filter(Boolean))

const wordsIn = (name: string, part: string): boolean => ` ${name} `.includes(` ${part} `)

/**
 * The city a division is named after: the largest place that shares its name,
 * or its largest place of all when the division's name holds that place's name
 * among other words (`Los Angeles County`, `Wien Stadt`). A smaller place does
 * not count then: New York state is not named after the village of York.
 */
function namesakeCity(bySize: readonly GeoNamesPlace[], folded: ReadonlySet<string>, names: DivisionInput['names']): GeoNamesPlace | undefined {
  // Without the names per language, GeoNames' untagged ones say that Vienna is Wien.
  const namesOfPlace = (p: GeoNamesPlace): string[] => [...namesOf(p.name, names?.get(p.id) ?? { display: {}, names: p.alternates })]
  const same = bySize.find(p => namesOfPlace(p).some(n => folded.has(n)))
  if (same || !bySize[0])
    return same
  return namesOfPlace(bySize[0]).some(n => [...folded].some(d => wordsIn(d, n))) ? bySize[0] : undefined
}

export interface DivisionInput {
  countries: readonly Division[]
  regions: readonly Division[]
  districts: readonly Division[]
  places: readonly GeoNamesPlace[]
  /** Each place's district code (`parsePlaceDistricts`). */
  placeDistricts: ReadonlyMap<number, string>
  /** The place documents made from `places`, for a namesake city's importance. */
  importance: (place: GeoNamesPlace) => number
  /** The approved `DataSource` slug of a country, or undefined to leave it out. */
  sourceFor: (country: string) => string | undefined
  names?: ReadonlyMap<number, PlaceNames>
}

export interface DivisionsResult {
  documents: StreetImportDocument[]
  counts: Record<DivisionKind, number>
}

/**
 * The division documents. A division without a populated place has no point and
 * is left out; districts are kept for countries with an address profile, where
 * people type them.
 */
export function divisionDocuments(input: DivisionInput): DivisionsResult {
  const members = new Map<string, GeoNamesPlace[]>()
  const add = (code: string | undefined, place: GeoNamesPlace): void => {
    if (!code)
      return
    const list = members.get(code)
    if (list) list.push(place)
    else members.set(code, [place])
  }
  for (const place of input.places) {
    if (!/^PPL/.test(place.feature))
      continue
    add(place.country, place)
    if (place.admin1) add(`${place.country}.${place.admin1}`, place)
    add(input.placeDistricts.get(place.id), place)
  }

  const documents: StreetImportDocument[] = []
  const counts: DivisionsResult['counts'] = { country: 0, region: 0, district: 0 }
  const regionNames = new Map(input.regions.map(r => [r.code, r]))
  for (const division of [...input.countries, ...input.regions, ...input.districts]) {
    const inside = members.get(division.code)
    const source = input.sourceFor(division.country)
    if (!inside?.length || !source || (division.kind === 'district' && !profileFor(division.country)))
      continue
    // Réunion is a country to GeoNames, and a region of France to its addresses (#419).
    const part = division.kind === 'country' ? PARTS[division.country] : undefined
    const kind = part ? 'region' : division.kind
    const names = input.names?.get(division.id)
    const folded = namesOf(division.name, names)
    const region = division.kind === 'district' ? regionNames.get(division.code.split('.').slice(0, 2).join('.')) : undefined
    // Madrid the province is Madrid the region.
    if (region && folded.has(foldText(region.name)))
      continue

    const extent = extentOf(inside)
    const population = division.population || extent.people
    let importance = placeImportance({ population, level: LEVEL[kind] })
    if (kind !== 'country') {
      const city = namesakeCity(extent.whole, folded, input.names)
      if (city && city.population >= SAME_AS_CITY * extent.people)
        continue
      if (city)
        importance = Math.max(0, Math.min(importance, input.importance(city) - 1))
    }

    const doc = toPlaceDocument({
      id: division.id,
      name: part?.name ?? division.name,
      ascii: division.ascii,
      alternates: [...part?.also ?? []],
      lat: extent.location[0],
      lng: extent.location[1],
      feature: '',
      country: homeCountry(division.country),
      admin1: '',
      population,
      timezone: '',
    }, region?.name, source, names)
    if (!doc.name)
      continue
    documents.push({ ...doc, kind, bbox: extent.bbox, importance })
    counts[kind]++
  }
  return { documents, counts }
}
