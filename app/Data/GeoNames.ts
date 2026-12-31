/** GeoNames' tables on disk, downloaded once and shared by the place documents (#29) and locality populations (#36). */

import type { GeoNamesDataset, GeoNamesPlace } from 'ts-maps/gazetteer'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { downloadGeoNames, parseGeoNamesCities } from 'ts-maps/gazetteer'
import { parsePlaceDistricts } from './Divisions'
import { downloadFile, tryAgain } from './Downloads'
import { findZipEntry, zipEntryStream } from './ZipEntry'

export type GeoNamesTables = Awaited<ReturnType<typeof downloadGeoNames>>

/** The table both use, so places and populations come from one download. */
export const GEONAMES_DATASET: GeoNamesDataset = 'cities500'

/** GeoNames tables, from the cache when this dataset was fetched before. */
export async function geonamesTables(cacheDir: string, dataset: GeoNamesDataset = GEONAMES_DATASET): Promise<GeoNamesTables> {
  const file = join(cacheDir, `${dataset}.json`)
  if (existsSync(file))
    return JSON.parse(readFileSync(file, 'utf8')) as GeoNamesTables
  const tables = await tryAgain(`GeoNames ${dataset}`, () => downloadGeoNames({ dataset }))
  mkdirSync(dirname(file), { recursive: true })
  // Two countries' jobs can fetch at once: a half-written file must never be read.
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(tables))
  renameSync(tmp, file)
  return tables
}

/** Every feature of one country, villages and hamlets included; `cities500` stops at 500 people. */
export const countryTableUrl = (country: string): string => `https://download.geonames.org/export/dump/${country.toUpperCase()}.zip`

/** Places that are no more: historical, abandoned and destroyed ones. */
const GONE: ReadonlySet<string> = new Set(['PPLCH', 'PPLH', 'PPLQ', 'PPLW'])

/**
 * People a place needs to be taken from a country's own table. Mexico's holds
 * every inhabited spot of the census, 243,000 ranches and single homes among
 * them, many under the name of who lives there.
 */
const MIN_PEOPLE: Readonly<Record<string, number>> = { MX: 50 }

/** Whether a place of a country's table is one people live in and call by that name. */
export function isLivingPlace(place: Pick<GeoNamesPlace, 'name' | 'feature' | 'country' | 'population'>): boolean {
  return /^PPL/.test(place.feature)
    && !GONE.has(place.feature)
    && !/\(historical\)/i.test(place.name)
    // `Maur / Chaibler`: a census quarter of Switzerland's statistics office.
    && !(place.feature === 'PPLX' && place.name.includes(' / '))
    && place.population >= (MIN_PEOPLE[place.country] ?? 0)
}

export interface CountryPlaces {
  places: GeoNamesPlace[]
  /** Each place's second-level division (`GB.ENG.D4`), by GeoNames id. */
  districts: Map<number, string>
  /** The name of each place's third-level division (`Opština Subotica`), by GeoNames id, where the table has one. */
  municipalities: Map<number, string>
}

/** The lines of a country's own table, in batches; the table is downloaded once into `cacheDir`. */
export async function* countryTableLines(cacheDir: string, country: string, fetchImpl: typeof fetch = fetch): AsyncGenerator<string[]> {
  const code = country.toUpperCase()
  const file = join(cacheDir, `${code}.zip`)
  if (!existsSync(file)) {
    mkdirSync(cacheDir, { recursive: true })
    // Two countries' jobs can fetch at once: a half-written file must never be read.
    const partial = `${file}.${process.pid}.part`
    await downloadFile(countryTableUrl(code), partial, `GeoNames ${code}: download`, { fetch: fetchImpl })
    renameSync(partial, file)
  }
  const entry = findZipEntry(file, `${code}.txt`)
  if (!entry)
    throw new Error(`${file} holds no ${code}.txt`)
  let rest = ''
  for await (const text of zipEntryStream(file, entry).pipeThrough(new TextDecoderStream() as never) as unknown as AsyncIterable<string>) {
    const lines = (rest + text).split('\n')
    rest = lines.pop()!
    yield lines
  }
  yield [rest]
}

/** The populated places of `country`, of any size (#356). */
export async function countryPlaces(cacheDir: string, country: string, fetchImpl: typeof fetch = fetch): Promise<CountryPlaces> {
  const places: GeoNamesPlace[] = []
  const districts = new Map<number, string>()
  const municipalityNames = new Map<string, string>()
  const municipalityCodes = new Map<number, string>()
  // Most lines are streams, hills and farms: only class P is parsed, and the names of municipalities are read.
  const take = (lines: string[]): void => {
    for (const line of lines) {
      const f = line.split('\t', 13)
      const code = f[12] && `${f[10]}.${f[11]}.${f[12]}`
      if (code && f[7] === 'ADM3')
        municipalityNames.set(code, f[1]!)
      else if (code && f[6] === 'P')
        municipalityCodes.set(Number(f[0]), code)
    }
    const populated = lines.filter(line => line.split('\t', 7)[6] === 'P').join('\n')
    const codes = parsePlaceDistricts(populated)
    for (const place of parseGeoNamesCities(populated)) {
      if (!isLivingPlace(place))
        continue
      places.push(place)
      const code = codes.get(place.id)
      if (code)
        districts.set(place.id, code)
    }
  }
  for await (const lines of countryTableLines(cacheDir, country, fetchImpl))
    take(lines)
  const municipalities = new Map<number, string>()
  for (const { id } of places) {
    const name = municipalityNames.get(municipalityCodes.get(id) ?? '')
    if (name)
      municipalities.set(id, name)
  }
  return { places, districts, municipalities }
}

/** The approved GeoNames `DataSource` slug a country's records count under; undefined when none may be ingested. */
export function geonamesSourceFor(country: string, approved: ReadonlySet<string>): string | undefined {
  const specific = `geonames-${country.toLowerCase()}`
  return approved.has(specific) ? specific : approved.has('geonames-global') ? 'geonames-global' : undefined
}
