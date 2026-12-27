/**
 * House numbers from the United Kingdom's food hygiene register (#380), licence row S85.
 *
 * Great Britain has no open address register, and its houses are those of
 * businesses (app/Data/BusinessHouses.ts). The Food Standards Agency publishes
 * all 617,000 premises that sell or serve food, one file per local authority,
 * with the address and a position for three in four of them.
 *
 * Kept of a premises are the house number, the street and the point: never its
 * name, rating, postcode or anything else. Many a first line is the name
 * (`Fish And Chip Shop, 5 The Street`), so only what follows a number is read,
 * and the number that stands before a building's name stays with that
 * (`10 Arndale House, Durham Road` is no number 10 of Durham Road).
 *
 * Compared with 207,000 houses that Overture's businesses have too, 96% lie
 * within 150 m. That is as true of a point that several addresses share as of
 * one of a single address.
 */

import type { KeptSource } from './KeptSources'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { again, answered } from './again'
import { duckdbExec } from './duckdb'
import { keptSource } from './KeptSources'
import { freshWriter } from './sink'
import { quoteSql } from './Staging'

/** `DataSource` slug of the register. */
export const FOOD_REGISTER_SOURCE = 'fsa-gb-food-hygiene'
export const FOOD_REGISTER_URL = 'https://api.ratings.food.gov.uk/Authorities'
const fileUrl = (code: string): string => `https://ratings.food.gov.uk/OpenDataFiles/FHRS${code}en-GB.json`

/** The fewest authorities and houses it may hold: a cut-off download must not pass. */
const LEAST = { authorities: 350, houses: 200_000 }
/** Files asked for at once. */
const AT_ONCE = 4

export interface Premises {
  AddressLine1?: string | null
  AddressLine2?: string | null
  AddressLine3?: string | null
  AddressLine4?: string | null
  Geocode?: { Latitude?: string | null, Longitude?: string | null } | null
}

export interface RegisterHouse {
  number: string
  /** The street as written, and what may follow it without a comma: `Church Street Ladybank Cupar Fife`. */
  street: string
  lat: number
  lon: number
}

/** `12`, `12a`, `12-14`, `12 & 14`, then the street. */
const NUMBERED = /^(\d{1,5}) ?([a-z]\b)?(?: ?[-–/&] ?\d{1,5} ?(?:[a-z]\b)?)*[ ,]+(?=\S*\p{L})(.+)$/iu
const NUMBER_ALONE = /^\d{1,5} ?[a-z]?(?: ?[-–/&] ?\d{1,5} ?[a-z]?)*$/iu

/** The house number, street and point of one premises; undefined where it has no such address. */
export function registerHouse(premises: Premises): RegisterHouse | undefined {
  const lat = Number.parseFloat(premises.Geocode?.Latitude ?? '')
  const lon = Number.parseFloat(premises.Geocode?.Longitude ?? '')
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0))
    return undefined
  const parts = [premises.AddressLine1, premises.AddressLine2, premises.AddressLine3, premises.AddressLine4]
    .flatMap(line => (line ?? '').split(/[,;]/)).map(part => part.trim().replace(/\s+/g, ' ')).filter(Boolean)
  for (const [i, part] of parts.entries()) {
    // `173, Queens Road` and `12-18, Ragstone Street` put a comma behind the number.
    const line = NUMBER_ALONE.test(part) && parts[i + 1] ? `${part} ${parts[i + 1]}` : part
    const [, digits, letter = '', street] = NUMBERED.exec(line) ?? []
    if (digits && street && !digits.startsWith('0'))
      return { number: `${digits}${letter}`.toUpperCase(), street, lat, lon }
  }
  return undefined
}

/**
 * Words behind a street's name that make it another place: 4 Station Road
 * Industrial Estate is not 4 Station Road, nor is Park Lane North Park Lane.
 */
const ANOTHER_PLACE = new Set(['north', 'south', 'east', 'west', 'upper', 'lower', 'estate', 'industrial', 'trading', 'business', 'retail', 'shopping', 'centre', 'center', 'park', 'court', 'house', 'mews', 'parade', 'precinct', 'arcade', 'market', 'buildings', 'terrace', 'cottages', 'gardens', 'close', 'square', 'lane', 'street', 'road', 'avenue', 'drive', 'place', 'way', 'crescent', 'grove', 'hill'])

/**
 * The street alone, for a line with no comma before its town: `Church Street
 * Ladybank Cupar Fife`, `Church Street Ladybank Cupar`, `Church Street
 * Ladybank`, `Church Street`, the longest first. The build takes the first one
 * that is a street near.
 */
export function streetReadings(street: string): string[] {
  const words = street.split(' ')
  const readings = [street]
  for (let n = words.length - 1; n >= 2 && !ANOTHER_PLACE.has(words[n]!.toLowerCase().replace(/[^a-z]/g, '')); n--)
    readings.push(words.slice(0, n).join(' '))
  return readings
}

export const foodRegisterFile = (dir: string): string => join(dir, 'food-register.parquet')

export interface PrepareFoodRegisterOptions {
  /** The snapshot's name, `YYYY-MM-DD` (config.mapshq.build.foodRegisterVersion). */
  version: string
  dir: string
  fetch?: typeof fetch
  /** Where a snapshot is kept; null keeps none. */
  kept?: KeptSource | null
  /** Fewer than these are a cut-off download (tests). */
  least?: typeof LEAST
}

/** The register's houses as Parquet: `line` (the premises), `reading` (0 for the street as written), `number`, `street`, `lat`, `lon`. */
export async function prepareFoodRegister(options: PrepareFoodRegisterOptions): Promise<string> {
  const out = foodRegisterFile(options.dir)
  if (existsSync(out))
    return out
  const get = options.fetch ?? fetch
  const least = options.least ?? LEAST
  const kept = options.kept === undefined ? keptSource('food-register', options.version, 'food-register.parquet') : options.kept
  mkdirSync(options.dir, { recursive: true })
  const part = `${out}.part`
  rmSync(part, { force: true })
  if (await kept?.fetch(part)) {
    renameSync(part, out)
    return out
  }

  const { authorities } = await again(async () => {
    const listed = await get(FOOD_REGISTER_URL, { headers: { 'accept': 'application/json', 'x-api-version': '2' } })
    if (!listed.ok)
      throw answered(listed.status, `Food hygiene register: the list of authorities answered ${listed.status}`)
    return await listed.json() as { authorities: Array<{ LocalAuthorityIdCode: string }> }
  })
  const codes = authorities.map(a => a.LocalAuthorityIdCode).sort()
  if (codes.length < least.authorities)
    throw new Error(`Food hygiene register: ${codes.length} authorities, at least ${least.authorities} expected`)

  const lines = `${out}.ndjson`
  const writer = freshWriter(lines)
  let houses = 0
  const queue = codes.values()
  const work = async (): Promise<void> => {
    for (const code of queue) {
      const file = await again(async () => {
        const response = await get(fileUrl(code))
        if (!response.ok)
          throw answered(response.status, `Food hygiene register: authority ${code} answered ${response.status}`)
        return await response.json() as { FHRSEstablishment?: { EstablishmentCollection?: Premises[] | null } }
      })
      for (const premises of file.FHRSEstablishment?.EstablishmentCollection ?? []) {
        const house = registerHouse(premises)
        if (!house)
          continue
        houses++
        for (const [reading, street] of streetReadings(house.street).entries())
          writer.write(`${JSON.stringify({ line: houses, reading, ...house, street })}\n`)
      }
      await writer.flush()
    }
  }
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, work))
  }
  finally {
    await writer.end()
  }
  try {
    if (houses < least.houses)
      throw new Error(`Food hygiene register: ${houses} houses, at least ${least.houses} expected`)
    await duckdbExec(`COPY (SELECT * FROM read_json(${quoteSql(lines)}, format = 'newline_delimited', columns = {line: 'BIGINT', reading: 'INTEGER', number: 'VARCHAR', street: 'VARCHAR', lat: 'DOUBLE', lon: 'DOUBLE'}) ORDER BY street, number, lat, lon, reading) TO ${quoteSql(part)} (FORMAT parquet, COMPRESSION zstd)`)
    renameSync(part, out)
  }
  finally {
    rmSync(lines, { force: true })
  }
  await kept?.keep(out)
  return out
}
