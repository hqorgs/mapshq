/**
 * Streets, house numbers and towns from Ireland's valuation list (#381), licence row S86.
 *
 * Ireland's address file and its postcodes are sold, not open. Tailte Éireann
 * publishes the list of every property that pays commercial rates: 156,000
 * with an address and a point, renewed all the time (CC BY 4.0). Asked for are
 * the address lines and the point, one council at a time; no valuation, no use
 * and no Eircode, which has a licence of its own.
 *
 * The lines are written by hand: a unit, a company or a floor may come first,
 * and older ones have the valuer's own lot number instead of the house's:
 * `43.44/1 (LOCAL NO 26) TRIMGATE STREET, NAVAN, CO. MEATH` is 26 Trimgate
 * Street.
 */

import type { KeptSource } from './KeptSources'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { canonicalText } from '../Search/CountryProfile'
import { displayCase } from '../Search/displayCase'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { haversineMeters } from '../Search/StreetIndex'
import { again, answered } from './again'
import { duckdbExec, duckdbRows } from './duckdb'
import { downloadIrishPlaces, irishNames } from './IrishPlaces'
import { keptSource } from './KeptSources'
import { freshWriter } from './sink'
import { namesStreet, readBusinessLine, usualSpelling } from './sources/business-streets'
import { meanSql, quoteSql } from './Staging'

/** `DataSource` slug of the list. */
export const IRISH_VALUATION_SOURCE = 'tailte-ie-valuation'
export const IRISH_VALUATION_URL = 'https://opendata.tailte.ie/api/Property/GetProperties'
export const IRISH_VALUATION_VERSION_KEY = 'mapshq.ie_valuation.version'

const COUNTIES = ['CARLOW', 'CAVAN', 'CLARE', 'CORK', 'DONEGAL', 'FINGAL', 'GALWAY', 'KERRY', 'KILDARE', 'KILKENNY', 'LAOIS', 'LEITRIM', 'LONGFORD', 'LOUTH', 'MAYO', 'MEATH', 'MONAGHAN', 'OFFALY', 'ROSCOMMON', 'SLIGO', 'SOUTH DUBLIN', 'TIPPERARY', 'WESTMEATH', 'WEXFORD', 'WICKLOW']
/** The 31 councils as the service names them. */
export const IRISH_COUNCILS: readonly string[] = [...COUNTIES.map(c => `${c} COUNTY COUNCIL`), 'CORK CITY COUNCIL', 'DUBLIN CITY COUNCIL', 'GALWAY CITY COUNCIL', 'DUN LAOGHAIRE RATHDOWN CO CO', 'LIMERICK CITY AND COUNTY COUNCIL', 'WATERFORD CITY AND COUNTY COUNCIL']

export interface ValuationRow {
  Address1?: string | null
  Address2?: string | null
  Address3?: string | null
  Address4?: string | null
  Address5?: string | null
  Xitm?: number | null
  Yitm?: number | null
}

export interface ValuationAddress {
  street: string
  /** The house number; undefined where the line has none, or only a lot's. */
  number?: string
  /** The places behind the street, the nearest first: `Aughrim`, `Ballinasloe`. */
  places: string[]
}

/** The number on the door, beside the valuer's: `(LOCAL NO 26)`, `Local No. 4A`. */
const LOCAL_NUMBER = /\(?\s*\bLOCAL\s*NO\b\.?:?\s*(\d{1,4} ?[A-Z]?)\b\s*\)?/i
/** `Local No/Map Ref: 3.4a/1` says where the property is on the valuer's map, `(LOT NO: 37-40/2)` and `(Lot 83)` which lot it is. */
const MAP_REFERENCE = /\(?\s*\b(?:LOCAL\s*NO\s*\/\s*MAP\s*REF|MAP\s*REF|LOT(?:\s*NO)?)\b[.:]?\s*[^),;]*\)?/gi
/** Lots: `43.44/1`, `1AD`, `60B.61B`, `7AE`. */
const LOTS = /^(?:\d+[A-Z]*(?:[./]\d*[A-Z]*)+|\d+[A-Z]{2,3})\s+(?=\S*\p{L}{2})/iu
/** A note on the property (`(Gr Fl) Fitzwilliam Square`), and the other street of a corner (`Woodstock Street/Barrack Street`). */
const NOTE = /\([^)]*\)|(?<=\p{L}{3})\s*\/\s*\p{L}.*$/gu
/** A note with a comma in it, which would otherwise be cut in two: `(Gr Flr, Rear)`. */
const LONG_NOTE = /\((?![^)]*\bLOCAL\b)[^(),;]*[,;][^()]*\)/gi
/** The end of a note begun on another line: `Flr) Leeson Street Upper` (#430). */
const NOTE_END = /^[^()]*\)\s*/
/** What else stands before a street: `Fl Main Street`, `Gr.fl. New Antrim Street`, `(Inc. Pt. Main Street`. `Shop Street` and `Front Street` are names. */
const NOTE_BEFORE = /^(\d{1,4}\s?[A-Z]?\s+)?\(?(?:(?:incl?|pt)\.\s*(?:of\s+)?|pt\s+of\s+)*(?:(?:(?:f|g|gd|gr|grd|gnd|ground|first|second|third|fourth|top|basement|bsmt|bsmnt|ist|\d(?:st|nd|rd|th))\b\.?\s*|gr)?(?:fl|flr|floor)\b\.?\s*(?:(?:front|rear|rere|left|right)\s+(?=\S+\s+\S))?(?:shop\s+(?=\S+\s+\S))?|known\s+locally\s+as\s+|(?:local|supermarket|(?:rere|rear)(?:\s+of)?)\s+(?=\S+\s+\S))?/i
/** A note in square brackets and a firm's name in quotes: `[Rear of] Terenure Road East`, `'The Market Cafe' Kennedy Street`. */
const ASIDE = /\[[^\]]*\]/g
const FIRM = /^(\d{1,4}\s?[A-Z]?\s+)?'[^']+'\s+(?=\S+\s+\S)/i
/** A letter apart from its number (`12/ a Main Street`), and a mark between the number and the street (`5 - Gr. Fl. Left Market Square`). */
const LETTER_APART = /^(\d{1,4})\s*[-/]\s*([A-Z])\s+(?=\p{L}{2})/iu
const MARK_BETWEEN = /^(\d{1,4}\s?[A-Z]?)?\s*[-/&.*]\s*(?:[A-Z]\s+)?(?=\p{L}{2})/iu
/** The other street of a corner: `Lord Edward St OR Ivy Street`. */
const OTHER_STREET = /(?<=\b(?:st|street|rd|road|lane|ave|avenue|sq|square)\.?)\s+or\s+\p{L}.*$/iu
const COUNTY = /^(?:co|county)\b\.?\s*\p{L}+$|\s+(?:co|county)\b\.?\s*\p{L}+$/iu

/** A part of the house whose number follows, and a floor told by its number: `PT 9 HARSTONGE STREET`, `IN 46A (GR FL) MAIN STREET`, `51 FLR 1 GLADSTONE STREET`. */
const PART_OF = /^(?:(?:in|on|pt|part|ln)\.?\s*(?:of\s+)?)+(?=\d)/i
/** Several houses for one: `6 TO 9 ABBEY STREET`, `53-57/4 St Kieran Street`, `10 11A MAIN STREET`, `21/UNIT 7 DENNY STREET`. The first stands for all. */
const SEVERAL = /^(\d{1,4}[A-Z]?)(?:\s*(?:-|to|&|\+|,|\s)\s*\d{1,4}[A-Z]?)*(?:\s*\/\s*\d{1,2})?(?:\s*[-/]\s*unit\s+\w{1,3})?\s+(?=\p{L}|\()/iu
const FLOOR_NUMBER = /(?<=\d[A-Z]?\s+)(?:fl|flr|floor)\b\.?\s*-?\d\b/gi

function cleanValuationPart(part: string): string {
  return part.replace(PART_OF, '').replace(FLOOR_NUMBER, ' ').replace(SEVERAL, '$1 ').replace(MAP_REFERENCE, ' ').replace(LOCAL_NUMBER, ' ').replace(NOTE, ' ').replace(ASIDE, ' ').replace(/\s+/g, ' ').trim()
    .replace(NOTE_END, '').replace(FIRM, '$1').replace(LETTER_APART, '$1$2 ').replace(MARK_BETWEEN, '$1 ').trim().replace(NOTE_BEFORE, '$1').replace(OTHER_STREET, '')
}

/**
 * What is left of a note once the lots are off the line: `3AB/2 GR.FL CHURCH ROAD`, `51 FLR 1 GLADSTONE STREET`,
 * `14-17 (0 & -1). LEITRIM PLACE`, `22 PT GERALD GRIFFIN ST LOWER`, `OFF MAIN STREET` (#430). A word that a street
 * may be called by goes only where two more follow: `Rear Main Street`, and not `Shop Street`.
 */
const LEFT_OF_NOTE = new RegExp(`^(?:${[
  '[-/&.*()\\]\\s]+(?:[A-Z]\\s+(?=\\p{L}{2}))?',
  '\'[^\']+\'\\s+(?=\\S+\\s+\\S)',
  '(?:pt|part)\\b\\.?\\s*(?:of\\s+)?(?=\\S+\\s+\\S)',
  'inc(?:l|luding)?\\b\\.?\\s*(?=\\S+\\s+\\S)',
  '(?:(?:f|g|gd|gr|grd|gnd|ground|first|second|third|fourth|top|ist|lst|\\d(?:st|nd|rd|th))\\b\\.?\\s*)?(?:fl|flr|floor)\\b\\.?\\s*(?:-?\\d\\b\\s*)?(?:(?:front|left|right|shop)\\s+(?=\\S+\\s+\\S))?',
  '(?:and\\s+)?(?:gf|gfl|attic|basement|bsmt|bsmnt)\\b\\.?\\s*(?:front\\s+)?(?=\\S+\\s+\\S)',
  '(?:(?:front\\s*&\\s*)?rear|rere|off|at|local)\\s+(?:of\\s+)?(?=\\S+\\s+\\S)',
].join('|')})+`, 'iu')

/** The street, house number and places of one property's address lines; null when no line names a street. */
export function readValuationAddress(row: ValuationRow): ValuationAddress | null {
  const parts = [row.Address1, row.Address2, row.Address3, row.Address4, row.Address5]
    .flatMap(line => (line ?? '').replace(LONG_NOTE, ' ').replace(/\s+/g, ' ').trim().replace(/^!(?=\d{0,3}[A-Z]?\s)/, '1').split(/[,;]/)).map(part => part.trim().replace(/\.$/, '')).filter(Boolean)
  for (const [i, part] of parts.entries()) {
    const local = LOCAL_NUMBER.exec(part)?.[1]
    const line = cleanValuationPart(part)
    const lots = LOTS.exec(line)?.[0]
    const name = lots ? line.slice(lots.length) : line
    const joinedNext = /^\d{1,4}\s?[A-Z]?$/i.test(name) && parts[i + 1] ? cleanValuationPart(parts[i + 1]!) : ''
    const numbered = local ? `${local} ${name.replace(/^\d+\s?[A-Z]?\s+/i, '')}` : lots ? `1 ${name}` : joinedNext ? `${name} ${joinedNext}` : name
    const found = readBusinessLine('IE', numbered) ?? readBusinessLine('IE', `1 ${name}`)
    const street = found?.street.replace(LEFT_OF_NOTE, '').trim()
    if (!found || !street || !namesStreet('IE', street))
      continue
    const own = local || (!lots && /^\d/.test(numbered))
    const rest = parts.slice(joinedNext ? i + 2 : i + 1)
    return { street, ...own ? { number: found.number } : {}, places: rest.flatMap(placesOf) }
  }
  return null
}

/** `BALLYBOFEY/STRANORLAR` as two, `Dublin 17` as Dublin, `Cork City` as Cork; nothing for a county. */
function placesOf(part: string): string[] {
  const text = part.replace(/\([^)]*\)/g, ' ').replace(COUNTY, '').replace(/\s+(?:city|town)$/i, '').replace(/^(dublin|limerick|cork)\s*\d+\w?$/i, '$1').replace(/\s+/g, ' ').trim()
  return text.split('/').map(name => name.trim()).filter(name => foldText(name).length > 1 && !/\d/.test(name) && !/^(?:ireland|unit|floor|block)\b/i.test(name))
}

/** A town named in an address lies within this of the property; a name used farther away is another place. */
const TOWN_M = 15_000
/** A name the gazetteer has not (`Dún Laoghaire`) is a town's when this many properties use it, half of them within `TOGETHER_M` of their middle. */
const USED_BY = 10
const TOGETHER_M = 4_000
/** A property whose line names no town takes that of the nearest one within this. */
const NEIGHBOUR_M = 2_000
/** Cities whose suburbs people write with the city behind them: `Rathmines, Dublin 6`. */
const CITIES = new Set(['dublin', 'cork', 'galway', 'limerick', 'waterford'])
/** What a name may not have to be a town's. */
const NO_TOWN = /\b(?:business|industrial|retail|shopping|enterprise|technology|estate|centre|center|park|complex|house|building|airport|campus|college|hospital|village centre)\b/

interface Place { name: string, lat: number, lng: number }
export interface ValuationTown { locality: string, postalCity?: string }
export interface ReadProperty { street: string, number?: string, places: string[], lat: number, lng: number }

const middle = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1]!

/**
 * The town of each property, undefined where none is known. The nearest place
 * written that is a town is where the street is, the last one the post town it
 * is found by too: `Main Street, Aughrim, Ballinasloe`. In a city it is the
 * other way round.
 */
export function valuationTowns(properties: readonly ReadProperty[], gazetteer: ReadonlyArray<Place>): Array<ValuationTown | undefined> {
  const towns = new Map<string, Place[]>()
  const add = (place: Place): void => { towns.set(foldText(place.name), [...towns.get(foldText(place.name)) ?? [], place]) }
  gazetteer.forEach(add)
  const near = (name: string, at: ReadProperty): Place | undefined => towns.get(foldText(name))?.find(town => haversineMeters(at, town) <= TOWN_M)

  const used = new Map<string, { spelled: Map<string, number>, at: ReadProperty[] }>()
  for (const property of properties) {
    for (const name of property.places) {
      if (near(name, property) || NO_TOWN.test(foldText(name)) || namesStreet('IE', name))
        continue
      const entry = used.get(foldText(name)) ?? { spelled: new Map<string, number>(), at: [] }
      entry.spelled.set(name, (entry.spelled.get(name) ?? 0) + 1)
      entry.at.push(property)
      used.set(foldText(name), entry)
    }
  }
  for (const { spelled, at } of used.values()) {
    const centre = { lat: middle(at.map(p => p.lat)), lng: middle(at.map(p => p.lng)) }
    if (at.length < USED_BY || at.filter(p => haversineMeters(p, centre) <= TOGETHER_M).length * 2 < at.length)
      continue
    const [written] = [...spelled].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]!
    add({ name: displayCase(written.toUpperCase(), ['en', 'ga']), ...centre })
  }

  const found = properties.map((property): ValuationTown | undefined => {
    const named = property.places.flatMap(name => near(name, property)?.name ?? [])
    const [first, last] = [named[0], named.at(-1)]
    if (!first || !last)
      return undefined
    const [locality, postalCity] = CITIES.has(foldText(last)) ? [last, first] : [first, last]
    return { locality, ...locality === postalCity ? {} : { postalCity } }
  })

  // The nearest property with a town, by a grid of cells as wide as the reach.
  const cell = (at: { lat: number, lng: number }, dy = 0, dx = 0): string => `${Math.floor(at.lat / 0.018) + dy} ${Math.floor(at.lng / 0.03) + dx}`
  const cells = new Map<string, number[]>()
  for (const [i, property] of properties.entries()) {
    if (found[i])
      cells.set(cell(property), [...cells.get(cell(property)) ?? [], i])
  }
  return found.map((town, i) => {
    if (town)
      return town
    let best: number | undefined
    let reach = NEIGHBOUR_M
    for (let k = 0; k < 9; k++) {
      for (const j of cells.get(cell(properties[i]!, Math.floor(k / 3) - 1, k % 3 - 1)) ?? []) {
        const metres = haversineMeters(properties[i]!, properties[j]!)
        if (metres < reach) {
          best = j
          reach = metres
        }
      }
    }
    return best === undefined ? undefined : found[best]
  })
}

/** The columns `prepareIrishValuation` writes and `ie-valuation.sql` reads. */
export const IRISH_VALUATION_COLUMNS: Readonly<Record<string, string>> = {
  source_id: 'VARCHAR',
  locality: 'VARCHAR',
  postal_city: 'VARCHAR',
  street: 'VARCHAR',
  number: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
}

/** Properties at one number farther apart than this say nothing about where it is. */
const ONE_HOUSE_M = 150
/** Fewer properties with a street than this is a cut-off download. */
const LEAST = 60_000
/** Between two councils: the service is a small one. */
const PAUSE_MS = 1_000

/** One row per house, with the middle of its properties, and one per 100 metres or so of a street for those without a number. */
const housesSql = (read: string, out: string, version: string): string => `
CREATE TEMP TABLE r AS SELECT * FROM read_json(${quoteSql(read)}, format = 'newline_delimited', columns = {k: 'VARCHAR', street: 'VARCHAR', number: 'VARCHAR', locality: 'VARCHAR', postal_city: 'VARCHAR', lat: 'DOUBLE', lon: 'DOUBLE'});
CREATE TEMP TABLE h AS SELECT k, any_value(street) AS street, number, locality, mode(postal_city ORDER BY postal_city) AS postal_city, any_value(mid_lat) AS lat, any_value(mid_lon) AS lon,
    count(*) FILTER (111320 * sqrt(pow(lat - mid_lat, 2) + pow((lon - mid_lon) * cos(radians(mid_lat)), 2)) <= ${ONE_HOUSE_M}) * 2 > count(*) AS together
  FROM (SELECT *, median(lat) OVER w AS mid_lat, median(lon) OVER w AS mid_lon FROM r WHERE number IS NOT NULL WINDOW w AS (PARTITION BY k, number, locality)) GROUP BY k, number, locality;
COPY (
  SELECT concat_ws('/', k, foldless, coalesce(number, ''), row_number() OVER (PARTITION BY k, foldless, number ORDER BY lat, lon)) AS source_id, locality, postal_city, street, number, round(lat, 6)::DOUBLE AS lat, round(lon, 6)::DOUBLE AS lon
  FROM (
    SELECT k, street, number, locality, lower(locality) AS foldless, postal_city, lat, lon FROM h WHERE together
    UNION ALL
    SELECT k, any_value(street), NULL, locality, lower(locality), mode(postal_city ORDER BY postal_city), ${meanSql('lat')}, ${meanSql('lon')} FROM r GROUP BY k, locality, floor(lat * 1000), floor(lon * 600)
  ) ORDER BY street, locality, number, lat, lon
) TO ${quoteSql(out)} (FORMAT PARQUET, COMPRESSION ZSTD, KV_METADATA { ${quoteSql(IRISH_VALUATION_VERSION_KEY)}: ${quoteSql(version)} });`

export interface PrepareIrishValuationOptions {
  /** The snapshot's name, `YYYY-MM-DD` (config.mapshq.build.ieValuationVersion). */
  version: string
  dir: string
  fetch?: typeof fetch
  /** Where a snapshot is kept; null keeps none. */
  kept?: KeptSource | null
  councils?: readonly string[]
  least?: number
  pauseMs?: number
  onProgress?: (message: string) => void | Promise<void>
}

/** Writes the houses and streets of one snapshot of the list, once. */
export async function prepareIrishValuation(options: PrepareIrishValuationOptions): Promise<string> {
  const { version, dir } = options
  const get = options.fetch ?? fetch
  const out = join(dir, 'ie-valuation.parquet')
  if (existsSync(out))
    return out
  const kept = options.kept === undefined ? keptSource('ie-valuation', version, 'ie-valuation.parquet') : options.kept
  mkdirSync(dir, { recursive: true })
  const [lines, points, rows, part] = ['lines.ndjson', 'points.parquet', 'rows.ndjson', 'out.parquet'].map(name => join(dir, `.${process.pid}-${name}`)) as [string, string, string, string]
  try {
    if (await kept?.fetch(part)) {
      renameSync(part, out)
      return out
    }
    const profile = profileFor('IE')!
    const spellings = new Map<string, Map<string, number>>()
    let read = 0
    const writer = freshWriter(lines)
    try {
      for (const council of options.councils ?? IRISH_COUNCILS) {
        await options.onProgress?.(`reading ${council}`)
        // The address and the point (`ITM`) are all that is asked for. It answers JSON whatever the format.
        const list = await again(async () => {
          const response = await get(`${IRISH_VALUATION_URL}?${new URLSearchParams({ Fields: 'Address,ITM', LocalAuthority: council, Format: 'csv', Download: 'false' })}`)
          const properties = response.ok ? await response.json() as ValuationRow[] : undefined
          if (!Array.isArray(properties) || properties.length === 0)
            throw answered(response.status, `Irish valuation list: ${council} answered ${response.status} and no properties`)
          return properties
        })
        for (const row of list) {
          const address = row.Xitm && row.Yitm ? readValuationAddress(row) : null
          if (!address)
            continue
          const k = canonicalText(address.street, profile)
          const names = spellings.get(k) ?? new Map<string, number>()
          names.set(address.street, (names.get(address.street) ?? 0) + 1)
          spellings.set(k, names)
          writer.write(`${JSON.stringify({ i: read++, k, number: address.number ?? null, places: address.places, x: row.Xitm, y: row.Yitm })}\n`)
        }
        await Bun.sleep(options.pauseMs ?? PAUSE_MS)
      }
    }
    finally {
      await writer.end()
    }
    if (read < (options.least ?? LEAST))
      throw new Error(`Irish valuation list: ${read} properties on a street, at least ${options.least ?? LEAST} expected`)

    // Irish Transverse Mercator to WGS 84.
    await duckdbExec(`INSTALL spatial; LOAD spatial; COPY (SELECT * EXCLUDE p, ST_Y(p) AS lat, ST_X(p) AS lng FROM (SELECT * EXCLUDE (x, y), ST_Transform(ST_Point(x, y), 'EPSG:2157', 'EPSG:4326', true) AS p
      FROM read_json(${quoteSql(lines)}, format = 'newline_delimited', columns = {i: 'BIGINT', k: 'VARCHAR', number: 'VARCHAR', places: 'VARCHAR[]', x: 'DOUBLE', y: 'DOUBLE'})) ORDER BY i) TO ${quoteSql(points)} (FORMAT parquet)`)
    const properties: Array<ReadProperty & { k: string }> = []
    for await (const { k, number, places, lat, lng } of duckdbRows<{ k: string, number: string | null, places: string[], lat: number, lng: number }>(`SELECT k, number, places, lat, lng FROM read_parquet(${quoteSql(points)}) ORDER BY i`))
      properties.push({ k, street: usualSpelling(spellings.get(k)!, 'IE'), ...number ? { number } : {}, places, lat, lng })

    await options.onProgress?.('finding towns')
    const gazetteer = (await downloadIrishPlaces(dir, get)).filter(record => record.English_Na && !record.ID).flatMap(record => irishNames(record.English_Na!).map(name => ({ name, lat: record.lat, lng: record.lng })))
    const towns = valuationTowns(properties, gazetteer)
    const rowWriter = freshWriter(rows)
    try {
      for (const [i, { k, street, number, lat, lng }] of properties.entries()) {
        const town = towns[i]
        if (town)
          rowWriter.write(`${JSON.stringify({ k, street, number: number ?? null, locality: town.locality, postal_city: town.postalCity ?? null, lat, lon: lng })}\n`)
      }
    }
    finally {
      await rowWriter.end()
    }
    await duckdbExec(housesSql(rows, part, version))
    renameSync(part, out)
  }
  finally {
    for (const file of [lines, points, rows, part])
      rmSync(file, { force: true })
  }
  await kept?.keep(out)
  return out
}
