/**
 * The municipality of a settlement, for a register that names only the latter (#357).
 *
 * Croatia's register puts Ante Starčevića 153 in Mošćenica, 44253, and its people
 * write 44250 Petrinja. The post office of a postcode (app/Data/PostTowns.ts)
 * answers part of these: Silba has its own, and Zadar is what is written. GeoNames'
 * table of the country has each settlement with its municipality, and the one of
 * the same name nearest to the addresses is theirs. Of the 1.68M Croatian
 * addresses 83% get a municipality this way; most others stand in a town that is
 * its own.
 *
 * Serbia's names the cadastral municipality and has no postcodes: Batinska 6 is in
 * Palić, and written Subotica (#361). Many a name is there several times, and some
 * are in no table (`Žednik` is two villages); where no settlement near has the name,
 * the municipality that the three nearest ones share is taken.
 *
 * A street is found by the municipality too. What it shows, and its key, stay the
 * settlement's.
 */

import { rmSync } from 'node:fs'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { haversineMeters } from '../Search/StreetIndex'
import { downloadAdmin2, parseDivisions } from './Divisions'
import { duckdbExec, duckdbRows } from './duckdb'
import { countryPlaces, geonamesSourceFor } from './GeoNames'
import { quoteSql } from './Staging'

interface MunicipalityNames {
  /** The level of GeoNames' divisions that is the municipality. */
  level: 2 | 3
  /** What GeoNames puts around its name: `Grad Petrinja`, `Općina Vojnić`, `Novigrad Općina`, `Opština Kragujevac`. */
  around: RegExp
  /** A city whose districts GeoNames lists as municipalities, by the region they are in: `Novi Zagreb - zapad`. */
  cityOfRegion?: Readonly<Record<string, string>>
  /** A settlement without a namesake near is in the municipality of those around it. */
  byNeighbours?: boolean
}

const MUNICIPALITIES: Readonly<Record<string, MunicipalityNames>> = {
  HR: { level: 2, around: /^(?:Grad|Općina|Town of|Municipality of) | [Oo]pćina$/g, cityOfRegion: { 'HR.21': 'Zagreb' } },
  // `Opština Beograd-Zemun` is Zemun, which people write; `Opština Niš-Medijana` is Niš, whose parts they do not.
  RS: { level: 3, around: /^Opština (?:Beograd-)?|(?<=^Opština Niš)-.+$|-grad$/g, byNeighbours: true },
}

/** A settlement of the same name farther away than this is another one: Croatia has six called Grab. */
const SAME_SETTLEMENT_M = 10_000

/** Cells of a tenth of a degree tell settlements of one name apart where no postcode does. */
const CELLS_PER_DEGREE = 10
const cellOf = (degrees: number): number => Math.floor(degrees * CELLS_PER_DEGREE)
export const settlementCell = (degrees: string): string => `CAST(floor(${degrees} * ${CELLS_PER_DEGREE}) AS INTEGER)`

export interface Settlement {
  /** Its folded name. */
  key: string
  lat: number
  lng: number
  municipality: string
}

/** The country's settlements with their municipality; undefined for a country whose register names it, or whose source is not approved. */
export async function settlementsOf(options: { country: string, cacheDir: string, approved: ReadonlySet<string>, fetch?: typeof fetch }): Promise<Settlement[] | undefined> {
  const country = options.country.toUpperCase()
  const known = MUNICIPALITIES[country]
  if (!known || !geonamesSourceFor(country, options.approved))
    return undefined
  const plain = (name: string): string => name.replace(known.around, '').trim()
  const { places, districts, municipalities } = await countryPlaces(options.cacheDir, country, options.fetch)
  const names = new Map(known.level === 3
    ? []
    : parseDivisions(await downloadAdmin2(options.cacheDir, options.fetch), 'district')
        .filter(division => division.country === country)
        .map(division => [division.code, known.cityOfRegion?.[division.code.slice(0, division.code.lastIndexOf('.'))] ?? plain(division.name)]))
  return places.flatMap((place) => {
    const municipality = known.level === 3 ? plain(municipalities.get(place.id) ?? '') : names.get(districts.get(place.id) ?? '')
    return municipality ? [{ key: foldText(place.name), lat: place.lat, lng: place.lng, municipality }] : []
  })
}

/** The municipality that the three settlements nearest to a point share; undefined at the border of two. */
function municipalityAround(at: { lat: number, lng: number }, byCell: ReadonlyMap<string, readonly Settlement[]>): string | undefined {
  const near = [-1, 0, 1].flatMap(y => [-1, 0, 1].flatMap(x => byCell.get(`${cellOf(at.lat) + y} ${cellOf(at.lng) + x}`) ?? []))
    .map(({ municipality, lat, lng }) => ({ municipality, metres: haversineMeters({ lat, lng }, at) }))
    .sort((x, y) => x.metres - y.metres)
    .slice(0, 3)
  return near.length === 3 && near.every(({ municipality }) => municipality === near[0]!.municipality) ? near[0]!.municipality : undefined
}

/**
 * Writes `(locality, postcode, cell_lat, cell_lon, town)` to `out` for the localities of `rows` (a FROM clause) whose
 * municipality has another name, and answers how many. The postcode and the cell tell two settlements of one name apart.
 */
export async function writeSettlementTowns(country: string, rows: string, settlements: readonly Settlement[], out: string): Promise<number> {
  const profile = profileFor(country)
  const byName = Map.groupBy(settlements, settlement => settlement.key)
  const byCell = MUNICIPALITIES[country]?.byNeighbours ? Map.groupBy(settlements, ({ lat, lng }) => `${cellOf(lat)} ${cellOf(lng)}`) : undefined
  const lines: string[] = []
  for await (const group of duckdbRows<{ locality: string, postcode: string, cell_lat: number, cell_lon: number, lat: number, lon: number }>(`SELECT locality, coalesce(postcode, '') AS postcode, ${settlementCell('lat')} AS cell_lat, ${settlementCell('lon')} AS cell_lon, avg(lat) AS lat, avg(lon) AS lon FROM ${rows} WHERE locality IS NOT NULL GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`)) {
    const at = { lat: group.lat, lng: group.lon }
    const key = foldText(profile?.townName(group.locality, { at: group }) ?? group.locality)
    const nearest = (byName.get(key) ?? [])
      .map(settlement => ({ municipality: settlement.municipality, metres: haversineMeters(settlement, at) }))
      .filter(({ metres }) => metres < SAME_SETTLEMENT_M)
      .sort((x, y) => x.metres - y.metres)[0]
    const town = nearest?.municipality ?? (byCell && municipalityAround(at, byCell))
    if (town && foldText(town) !== key)
      lines.push(JSON.stringify({ locality: group.locality, postcode: group.postcode, cell_lat: group.cell_lat, cell_lon: group.cell_lon, town }))
  }
  if (!lines.length)
    return 0
  const text = `${out}.ndjson`
  try {
    await Bun.write(text, `${lines.join('\n')}\n`)
    await duckdbExec(`COPY (SELECT * FROM read_json(${quoteSql(text)}, format = 'newline_delimited', columns = {locality: 'VARCHAR', postcode: 'VARCHAR', cell_lat: 'INTEGER', cell_lon: 'INTEGER', town: 'VARCHAR'})) TO ${quoteSql(out)} (FORMAT parquet)`)
  }
  finally {
    rmSync(text, { force: true })
  }
  return lines.length
}
