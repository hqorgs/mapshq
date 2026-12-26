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
 * A street is found by the municipality too. What it shows, and its key, stay the
 * settlement's.
 */

import { rmSync } from 'node:fs'
import { foldText } from '../Search/normalize'
import { haversineMeters } from '../Search/StreetIndex'
import { downloadAdmin2, parseDivisions } from './Divisions'
import { duckdbExec, duckdbRows } from './duckdb'
import { countryPlaces, geonamesSourceFor } from './GeoNames'
import { quoteSql } from './Staging'

/** What GeoNames puts around a municipality's name: `Grad Petrinja`, `Općina Vojnić`, `Novigrad Općina`. */
const AROUND_NAME: Readonly<Record<string, RegExp>> = {
  HR: /^(?:Grad|Općina|Town of|Municipality of) | [Oo]pćina$/g,
}

/** A city whose districts GeoNames lists as municipalities, by the region they are in: `Novi Zagreb - zapad`. */
const CITY_OF_REGION: Readonly<Record<string, string>> = { 'HR.21': 'Zagreb' }

/** A settlement of the same name farther away than this is another one: Croatia has six called Grab. */
const SAME_SETTLEMENT_M = 10_000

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
  const around = AROUND_NAME[country]
  if (!around || !geonamesSourceFor(country, options.approved))
    return undefined
  const names = new Map(parseDivisions(await downloadAdmin2(options.cacheDir, options.fetch), 'district')
    .filter(division => division.country === country)
    .map(division => [division.code, CITY_OF_REGION[division.code.slice(0, division.code.lastIndexOf('.'))] ?? division.name.replace(around, '').trim()]))
  const { places, districts } = await countryPlaces(options.cacheDir, country, options.fetch)
  return places.flatMap((place) => {
    const municipality = names.get(districts.get(place.id) ?? '')
    return municipality ? [{ key: foldText(place.name), lat: place.lat, lng: place.lng, municipality }] : []
  })
}

/**
 * Writes `(locality, postcode, town)` to `out` for the localities of `rows` (a FROM clause) whose
 * municipality has another name, and answers how many. The postcode tells two settlements of one name apart.
 */
export async function writeSettlementTowns(rows: string, settlements: readonly Settlement[], out: string): Promise<number> {
  const byName = Map.groupBy(settlements, settlement => settlement.key)
  const lines: string[] = []
  for await (const group of duckdbRows<{ locality: string, postcode: string, lat: number, lon: number }>(`SELECT locality, coalesce(postcode, '') AS postcode, avg(lat) AS lat, avg(lon) AS lon FROM ${rows} WHERE locality IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2`)) {
    const key = foldText(group.locality)
    const at = { lat: group.lat, lng: group.lon }
    const nearest = (byName.get(key) ?? [])
      .map(settlement => ({ municipality: settlement.municipality, metres: haversineMeters(settlement, at) }))
      .filter(({ metres }) => metres < SAME_SETTLEMENT_M)
      .sort((x, y) => x.metres - y.metres)[0]
    if (nearest && foldText(nearest.municipality) !== key)
      lines.push(JSON.stringify({ locality: group.locality, postcode: group.postcode, town: nearest.municipality }))
  }
  if (!lines.length)
    return 0
  const text = `${out}.ndjson`
  try {
    await Bun.write(text, `${lines.join('\n')}\n`)
    await duckdbExec(`COPY (SELECT * FROM read_json(${quoteSql(text)}, format = 'newline_delimited', columns = {locality: 'VARCHAR', postcode: 'VARCHAR', town: 'VARCHAR'})) TO ${quoteSql(out)} (FORMAT parquet)`)
  }
  finally {
    rmSync(text, { force: true })
  }
  return lines.length
}
