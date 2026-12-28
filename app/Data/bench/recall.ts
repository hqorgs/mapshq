/**
 * How many real addresses the search finds (#319).
 *
 * The golden queries and the coverage round trip are drawn from the index
 * itself, so neither can see a house the index does not have. This draws from
 * Overture's places instead: addresses businesses give of themselves, written
 * the way people write them, with a position of their own. For each it also
 * notes whether the open address data has the house nearby, which tells a gap
 * in the data from a search that misses.
 *
 * Only the address and the position are read, never a business's name.
 */
import { canonicalText } from '../../Search/CountryProfile'
import { profileFor } from '../../Search/profiles'
import { haversineMeters } from '../../Search/StreetIndex'
import { quoteSql } from '../Staging'
import { overturePath } from './streets'

/** The countries asked: the launch countries with enough places in Overture. */
export const RECALL_COUNTRIES = [
  'US', 'CA', 'MX', 'GB', 'IE', 'FR', 'DE', 'AT', 'CH', 'IT', 'ES', 'PT', 'NL', 'BE', 'LU', 'DK', 'SE', 'NO', 'FI', 'IS',
  'PL', 'CZ', 'SK', 'HU', 'RO', 'BG', 'GR', 'HR', 'SI', 'RS', 'EE', 'LV', 'LT',
] as const

/**
 * The places only this benchmark sees, one in 32 by the hash of their id: the build takes house numbers from
 * the others (app/Data/BusinessHouses.ts, #322). A condition on a column `id`.
 */
export const HELD_OUT = `md5(id) < '08'`

/** A business stands on its plot, its address point at the door: this far apart they still name one house. */
export const HOUSE_METERS = 300
/** A street's own point may lie well along it. */
export const STREET_METERS = 2_000

export interface RecallAddress {
  country: string
  /** Street and number, as the business writes them. */
  line: string
  town: string
  postcode: string | null
  region: string | null
  lat: number
  lng: number
  /** Address points of the open data within about 400 m. */
  near: number
  /** The open data's own entry with one of the numbers in `line` (Slovakia's `503/20` has two), on the street most like it. */
  street: string | null
  number: string | null
}

export interface RecallAnswer {
  text: string
  center: { lat: number, lng: number }
  placeType?: string
  properties?: { type?: string, house_number?: string | null, street?: string | null, postcode?: string | null }
}

/** `house`: found. `street`: its street, not the house. `other`: only answers elsewhere or of another kind. `none`: no answer. */
export type RecallVerdict = 'house' | 'street' | 'other' | 'none'

const digits = (text: string): string[] => text.match(/\d+/g) ?? []

/** What the person would type to find it. */
export function recallQuery(address: RecallAddress): string {
  return [address.line, [address.postcode, address.town].filter(Boolean).join(' '), ['US', 'CA'].includes(address.country) ? address.region : null].filter(Boolean).join(', ')
}

/** How much of a street's own name the address must name for the house to be the one meant: people leave out first names and titles. */
const SAME_STREET_SHARE = 0.6

/**
 * Whether the house the open data has nearby is the one asked for. Some street
 * has the number within 400 m nearly everywhere in a city: `Calle Iturbide 11`
 * near the shop at `Calle Hidalgo 11` says nothing about Hidalgo's.
 */
export function dataHasHouse(address: Pick<RecallAddress, 'country' | 'line' | 'street' | 'number'>): boolean {
  const profile = profileFor(address.country)
  if (!address.number || !address.street || !profile)
    return false
  const types = new Set(profile.streetTypes.values())
  const all = canonicalText(address.street, profile).split(' ')
  const own = all.filter(word => !types.has(word))
  const words = own.length ? own : all
  const asked = new Set(canonicalText(address.line, profile).split(' '))
  const length = (list: readonly string[]): number => list.reduce((sum, word) => sum + word.length, 0)
  return length(words.filter(word => asked.has(word))) >= SAME_STREET_SHARE * length(words)
}

/** Whether an answer of the kind asked for lies as near as a house must: the house, or its street at a good point (#417). */
export function isClose(address: RecallAddress, answers: readonly RecallAnswer[]): boolean {
  return answers.some(answer => answer.placeType === 'address' && haversineMeters(address, answer.center) <= HOUSE_METERS)
}

/** A postcode without its country's letters, its spaces and a US ZIP code's last four digits. */
const bareCode = (code: string | null | undefined, country: string): string =>
  (code ?? '').toUpperCase().replace(/^[A-Z]{1,2}-/, '').replace(/[^A-Z\d]/g, '').slice(0, country === 'US' ? 5 : undefined)

/**
 * Whether an answer is the very address asked for, wherever it lies: its number, its street and its postcode.
 * Where that is over 300 m from the business, the business is mostly on the map in the wrong place: the open
 * registers place a house at its door. It is counted apart, and never as found.
 */
export function namesAddress(address: RecallAddress, answers: readonly RecallAnswer[]): boolean {
  const written = new Set(digits(address.line))
  const code = bareCode(address.postcode, address.country)
  return code.length >= 4 && answers.some(({ properties }) => {
    const number = digits(properties?.house_number ?? '')
    return number.length > 0 && number.every(d => written.has(d)) && bareCode(properties?.postcode, address.country) === code
      && dataHasHouse({ country: address.country, line: address.line, street: properties?.street ?? null, number: number[0]! })
  })
}

/** Judged by number and position only, so a street the two sources spell differently still counts. */
export function judgeRecall(address: RecallAddress, answers: readonly RecallAnswer[]): RecallVerdict {
  if (!answers.length)
    return 'none'
  const written = new Set(digits(address.line))
  const meters = (answer: RecallAnswer): number => haversineMeters(address, answer.center)
  if (answers.some(answer => digits(answer.properties?.house_number ?? '').some(d => written.has(d)) && meters(answer) <= HOUSE_METERS))
    return 'house'
  return answers.some(answer => answer.placeType === 'address' && meters(answer) <= STREET_METERS) ? 'street' : 'other'
}

/**
 * The same addresses for the same Overture release, whatever machine draws
 * them. `perCountry` of each country, five times that for the United States.
 */
export function recallSampleSql(release: string, options: { perCountry: number, out: string, countries?: readonly string[], places?: string, addresses?: string }): string {
  const addresses = options.addresses ?? overturePath(release)
  const places = options.places ?? addresses.replace('theme=addresses/type=address', 'theme=places/type=place')
  const countries = (options.countries ?? RECALL_COUNTRIES).map(quoteSql).join(', ')
  const cell = (column: string): string => `floor(${column} * 400)::INTEGER`
  return `
-- Only the lowest few of each country are held: ranking every place filled a machine's disk.
CREATE TEMP TABLE sample AS SELECT row_number() OVER (ORDER BY country, i) AS k, country, unnest(place) FROM (
  SELECT country, unnest(top) AS place, generate_subscripts(top, 1) AS i FROM (
    SELECT addresses[1].country AS country, min_by({'line': trim(addresses[1].freeform), 'town': trim(addresses[1].locality), 'postcode': addresses[1].postcode, 'region': addresses[1].region,
      'lat': (bbox.ymin + bbox.ymax) / 2, 'lng': (bbox.xmin + bbox.xmax) / 2}, md5(id), ${options.perCountry * 5}) AS top
    FROM read_parquet(${quoteSql(places)})
    WHERE ${HELD_OUT} AND confidence > 0.9 AND addresses[1].country IN (${countries})
      AND regexp_matches(addresses[1].freeform, '\\d') AND regexp_matches(addresses[1].freeform, '\\p{L}{2}')
      AND length(addresses[1].freeform) BETWEEN 5 AND 70 AND coalesce(trim(addresses[1].locality), '') <> ''
    GROUP BY 1))
WHERE i <= CASE WHEN country = 'US' THEN ${options.perCountry * 5} ELSE ${options.perCountry} END;
CREATE TEMP TABLE cells AS SELECT DISTINCT ${cell('lng')} + dx AS x, ${cell('lat')} + dy AS y FROM sample, (SELECT unnest([-1, 0, 1]) AS dx), (SELECT unnest([-1, 0, 1]) AS dy);
CREATE TEMP TABLE points AS SELECT a.street, a.number, x, y FROM read_parquet(${quoteSql(addresses)}) a
  JOIN cells ON x = ${cell('a.bbox.xmin')} AND y = ${cell('a.bbox.ymin')};
CREATE TEMP TABLE found AS SELECT k, count(*) AS near,
  max_by({'street': p.street, 'number': p.number}, jaro_winkler_similarity(lower(strip_accents(p.street)), lower(strip_accents(trim(regexp_replace(line, '\\d+', '', 'g'))))))
    FILTER (list_has_any(regexp_extract_all(line, '\\d+'), regexp_extract_all(p.number, '\\d+'))) AS hit
  FROM sample s JOIN points p ON abs(p.x - ${cell('s.lng')}) <= 1 AND abs(p.y - ${cell('s.lat')}) <= 1 GROUP BY k;
COPY (SELECT country, line, town, postcode, region, round(lat, 6) AS lat, round(lng, 6) AS lng, coalesce(near, 0) AS near, hit.street AS street, hit.number AS number
  FROM sample LEFT JOIN found USING (k) ORDER BY k) TO ${quoteSql(options.out)} (FORMAT json);`
}

export interface RecallRow extends RecallAddress {
  verdict: RecallVerdict | 'unanswered'
  /** The same address asked without saying which country it is in. */
  worldwide: RecallVerdict | 'unanswered'
  /** An answer is this very address by number, street and postcode, but not within 300 m of the business. */
  elsewhere: boolean
  /** The house, or its street with a point within 300 m of the business. */
  close: boolean
  /** The first answer's text. */
  got: string | null
  gotWorldwide: string | null
  /** The time the street index took, by the answer's `Server-Timing`; null for an answer from the cache. */
  engineMs: number | null
  engineMsWorldwide: number | null
}

/** Waits before a search the API could not answer is asked again. */
const AGAIN_AFTER_MS = [1_000, 5_000]
/** The longest a refused search waits: a limit per second or per minute, not a month's allowance. */
const LONGEST_WAIT_MS = 60_000

/** How long to wait before asking again for the `tries`th time, or null when the answer stands: a 503 by our own waits, a 429 as long as it says. */
export function askAgainAfter(status: number, retryAfter: string | null, tries: number): number | null {
  const wait = AGAIN_AFTER_MS[tries - 1]
  if (wait === undefined || (status !== 503 && status !== 429))
    return null
  const asked = status === 429 ? Number(retryAfter ?? 1) * 1000 : wait
  return asked >= 0 && asked <= LONGEST_WAIT_MS ? Math.max(wait, asked) : null
}

/** The street index's share of an answer's `Server-Timing` header. */
export function engineMs(header: string | null): number | null {
  const found = /(?:^|,)\s*tier1;(?:[^,]*;)?dur=([\d.]+)/.exec(header ?? '')
  return found ? Number(found[1]) : null
}

/** Median, p95 and p99 of the times there are. */
export function engineTimes(times: ReadonlyArray<number | null>): string {
  const sorted = times.filter(ms => ms !== null).sort((a, b) => a - b)
  const at = (share: number): string => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)]!.toFixed(1) : 'n/a'
  return `| ${sorted.length} | ${at(0.5)} | ${at(0.95)} | ${at(0.99)} |`
}

export interface RecallSummary {
  country: string
  asked: number
  house: number
  street: number
  /** Of the houses not found, those with an answer that is the very address, somewhere else than the business. */
  elsewhere: number
  /** Answered within 300 m, by the house or its street. */
  close: number
  /** Houses found without the country. */
  worldwide: number
  /** Of the houses the open data has nearby, on the street asked for: how many there are, and how many were found. */
  known: number
  knownFound: number
}

export function summarizeRecall(rows: readonly RecallRow[]): RecallSummary[] {
  const by = new Map<string, RecallSummary>()
  for (const row of rows) {
    const s = by.get(row.country) ?? { country: row.country, asked: 0, house: 0, street: 0, elsewhere: 0, close: 0, worldwide: 0, known: 0, knownFound: 0 }
    by.set(row.country, s)
    s.asked++
    if (row.verdict === 'house') s.house++
    if (row.verdict === 'street') s.street++
    if (row.elsewhere) s.elsewhere++
    if (row.close) s.close++
    if (row.worldwide === 'house') s.worldwide++
    if (dataHasHouse(row)) {
      s.known++
      if (row.verdict === 'house') s.knownFound++
    }
  }
  return [...by.values()].sort((a, b) => a.house / a.asked - b.house / b.asked)
}

const percent = (part: number, whole: number): string => whole ? `${(100 * part / whole).toFixed(1)}%` : 'n/a'

export function recallMarkdown(rows: readonly RecallRow[], release: string): string {
  const summary = summarizeRecall(rows)
  return `# Real addresses found, release ${release}

Addresses businesses give of themselves (Overture places), asked of \`/v1/search\`. A house counts when an answer has its number within ${HOUSE_METERS} m. "Same address elsewhere" has the number, street and postcode asked for, but lies farther from the business: it does not count as found, though the business is mostly what lies wrong.

| Country | Asked | House found | Street only | House or street within 300 m | Same address elsewhere | House found without the country | The open data has the house | Of those, found |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${summary.map(s => `| ${s.country} | ${s.asked} | ${percent(s.house, s.asked)} | ${percent(s.street, s.asked)} | ${percent(s.close, s.asked)} | ${percent(s.elsewhere, s.asked)} | ${percent(s.worldwide, s.asked)} | ${percent(s.known, s.asked)} | ${percent(s.knownFound, s.known)} |`).join('\n')}

Searches the API could not answer in three tries: ${rows.flatMap(r => [r.verdict, r.worldwide]).filter(v => v === 'unanswered').length} of ${rows.length * 2}.

Time in the street index, one search after another, in milliseconds:

| | Searches | Median | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| With the country ${engineTimes(rows.map(r => r.engineMs))}
| Without ${engineTimes(rows.map(r => r.engineMsWorldwide))}
`
}
