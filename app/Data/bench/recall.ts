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
import { canonicalPostcode, coarsePostcode, POSTCODE_PATTERNS } from '../PostcodePatterns'
import { quoteSql } from '../Staging'
import { overturePath } from './streets'

/** The countries asked: the launch countries with enough places in Overture. */
export const RECALL_COUNTRIES = [
  'US', 'CA', 'MX', 'GB', 'IE', 'FR', 'DE', 'AT', 'CH', 'IT', 'ES', 'PT', 'NL', 'BE', 'LU', 'DK', 'SE', 'NO', 'FI', 'IS',
  'PL', 'CZ', 'SK', 'HU', 'RO', 'BG', 'GR', 'HR', 'SI', 'RS', 'EE', 'LV', 'LT', 'CY', 'MT', 'PH',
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
  properties?: { type?: string, house_number?: string | null, street?: string | null, postcode?: string | null, city?: string | null }
}

/** `house`: found. `street`: its street, not the house. `other`: only answers elsewhere or of another kind. `none`: no answer. */
export type RecallVerdict = 'house' | 'street' | 'other' | 'none'

/** What a point answers first: the business's `house`, another house of its `street`, only the right `town`, `other`, or `none`. */
export type ReverseVerdict = 'house' | 'street' | 'town' | 'other' | 'none'

const digits = (text: string): string[] => text.match(/\d+/g) ?? []
/** A number with an optional trailing letter (`13B`, `13 B`), for checking whether two house numbers conflict on suffix. */
const numberSuffixes = (text: string): Map<string, Set<string>> => {
  const map = new Map<string, Set<string>>()
  for (const match of text.matchAll(/\b(\d+)(?:\s?([a-z]))?\b/gi)) {
    const num = match[1]!
    const letter = match[2]?.toLowerCase() ?? ''
    const set = map.get(num) ?? new Set<string>()
    set.add(letter)
    map.set(num, set)
  }
  return map
}

function samePostcode(country: string, asked: string | null | undefined, answered: string | null | undefined): boolean {
  if (!asked || !answered)
    return false
  const norm = (raw: string): string => {
    const canonical = canonicalPostcode(country, raw)
    if (canonical) {
      const pattern = POSTCODE_PATTERNS[country.toUpperCase()]
      return pattern?.area ? pattern.area(canonical) : canonical
    }
    return raw.replace(/[\s-]+/g, '').toLowerCase()
  }
  const a = norm(asked)
  const b = norm(answered)
  if (!a || !b)
    return false
  if (a === b)
    return true
  const coarseA = coarsePostcode(country, asked)
  const coarseB = coarsePostcode(country, answered)
  return Boolean(coarseA && coarseB && (a === coarseA || b === coarseB) && coarseA === coarseB)
}

function sameHouseNumber(askedLine: string, answeredNumber: string | null | undefined): boolean {
  if (!answeredNumber)
    return false
  const askedDigits = new Set(digits(askedLine))
  const ansDigits = digits(answeredNumber)
  if (!ansDigits.length || !ansDigits.some(d => askedDigits.has(d)))
    return false
  const askedMap = numberSuffixes(askedLine)
  const ansMap = numberSuffixes(answeredNumber)
  for (const d of ansDigits) {
    if (!askedDigits.has(d))
      continue
    const aLetters = [...(askedMap.get(d) ?? [])].filter(Boolean)
    const bLetters = [...(ansMap.get(d) ?? [])].filter(Boolean)
    if (!aLetters.length || !bLetters.length || bLetters.some(l => aLetters.includes(l)))
      return true
  }
  return false
}

/**
 * Whether a missed search still answered the exact address asked for, by house
 * number, street and postcode, farther than `HOUSE_METERS` from the business's
 * own pin (#415). Never counts as found so runs stay comparable.
 */
export function sameAddressFar(address: RecallAddress, answers: readonly RecallAnswer[]): boolean {
  if (!answers.length || judgeRecall(address, answers) === 'house')
    return false
  return answers.some(answer =>
    answer.placeType !== 'place'
    && sameHouseNumber(address.line, answer.properties?.house_number)
    && samePostcode(address.country, address.postcode, answer.properties?.postcode)
    && dataHasHouse({ country: address.country, line: address.line, street: answer.properties?.street ?? null, number: answer.properties?.house_number ?? null })
    && haversineMeters(address, answer.center) > HOUSE_METERS,
  )
}

/** Whether an answer lies as near as a house must: the house, or its street at a good point (#417). */
export function isClose(address: RecallAddress, answers: readonly RecallAnswer[]): boolean {
  return answers.some(answer => answer.placeType === 'address' && haversineMeters(address, answer.center) <= HOUSE_METERS)
}

/** What the person would type to find it, in the order their country writes it. */
export function recallQuery(address: RecallAddress): string {
  const { country, line, town, postcode } = address
  // The places name a region `US-CA` or `CA`; some Italian ones by a number, which nobody writes.
  const region = address.region?.replace(`${country}-`, '') ?? ''
  const code = /^[A-Z]{2}$/.test(region) ? region : null
  const words = (...parts: Array<string | null>): string => parts.filter(Boolean).join(' ')
  if (country === 'US' || country === 'CA')
    return [line, town, words(code, postcode)].filter(Boolean).join(', ')
  return [line, words(postcode, town, country === 'IT' ? code : null)].filter(Boolean).join(', ')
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

const onStreet = ({ country, line }: RecallAddress, street: string | null | undefined, searched?: string): boolean => Boolean(street) && street === searched || dataHasHouse({ country, line, street: street ?? null, number: 'any' })
const isHouse = (address: RecallAddress, { properties }: RecallAnswer, searched?: string): boolean => sameHouseNumber(address.line, properties?.house_number) && onStreet(address, properties?.street, searched)

/**
 * The street a search for the address found it on, as the data writes it. A business writes `Vitosha Blvd`,
 * `F. R. Kreutzwaldi` or `Nils Grabbegatan` where the register has Булевард Витоша, Friedrich Reinhold
 * Kreutzwaldi and Nils Grabbenkatu, which no comparison of letters tells.
 */
export function streetFound(address: RecallAddress, answers: readonly RecallAnswer[]): string | undefined {
  const verdict = judgeRecall(address, answers)
  const found = verdict === 'house' ? answers.find(answer => judgeRecall(address, [answer]) === 'house') : verdict === 'street' ? answers.find(answer => judgeRecall(address, [answer]) === 'street') : undefined
  return found?.properties?.street ?? undefined
}

/** How well the first address at the business's own position is the one it gives (#441). `searched` is the street a search found it on. */
export function judgeReverse(address: RecallAddress, answers: readonly RecallAnswer[], searched?: string): ReverseVerdict {
  const first = answers[0]
  if (!first)
    return 'none'
  if (isHouse(address, first, searched))
    return 'house'
  if (onStreet(address, first.properties?.street, searched))
    return 'street'
  const profile = profileFor(address.country)
  const fold = (town: string): string => profile ? canonicalText(town, profile) : town.toLowerCase()
  return samePostcode(address.country, address.postcode, first.properties?.postcode) || fold(first.properties?.city ?? '') === fold(address.town) ? 'town' : 'other'
}

/** Whether the business's house is among the addresses at its position. */
export function reverseHasHouse(address: RecallAddress, answers: readonly RecallAnswer[], searched?: string): boolean {
  return answers.some(answer => isHouse(address, answer, searched))
}

/** Letters after which the suggestions are looked at (#445), then the whole address. */
const TYPED = [4, 6, 8, 10, 12, 14, 17, 20, 24, 30, 40]

/** What the field holds while the address is typed: each longer than the last, no two alike once spaces at the end are dropped. */
export function typedSoFar(address: RecallAddress): string[] {
  const query = recallQuery(address)
  return [...new Set([...TYPED.filter(length => length < query.length).map(length => query.slice(0, length).trimEnd()), query])]
}

/** Where the person's map is: in the same town, not at the door. */
export function mapNear({ lat, lng }: Pick<RecallAddress, 'lat' | 'lng'>): string {
  return `${(lat + 0.02).toFixed(4)},${lng.toFixed(4)}`
}

/** Whether the business's street, or its house, is among the suggestions. `searched` is the street a search for the whole address found it on. */
export function showsStreet(address: RecallAddress, answers: readonly RecallAnswer[], searched?: string): boolean {
  return answers.some(answer => answer.placeType === 'address' && onStreet(address, answer.properties?.street, searched) && haversineMeters(address, answer.center) <= STREET_METERS)
}

export interface RecallRow extends RecallAddress {
  /** Letters typed when the street was first suggested (#445); null when the whole address did not show it, missing when it was not typed. */
  letters?: number | null
  /** What `/v1/reverse` says at the business's position (#441), and its first answer. */
  reverse?: ReverseVerdict | 'unanswered'
  reverseAmong?: boolean
  gotReverse?: string | null
  verdict: RecallVerdict | 'unanswered'
  /** The same address asked without saying which country it is in. */
  worldwide: RecallVerdict | 'unanswered'
  /** Miss whose answer has the same house number, street and postcode farther than `HOUSE_METERS` (#415). */
  sameAddress?: boolean
  /** The house, or its street with a point within `HOUSE_METERS` of the business (#417). */
  close?: boolean
  /** The first answer's text. */
  got: string | null
  gotWorldwide: string | null
  /** The time the street index took, by the answer's `Server-Timing`; null for an answer from the cache. */
  engineMs: number | null
  engineMsWorldwide: number | null
  /** Part of the data could not be read in time, so a house may be missing from the answer. */
  degraded?: boolean
  degradedWorldwide?: boolean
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
  /** Misses whose answer has the same house number, street and postcode farther than `HOUSE_METERS` (#415). */
  sameAddress: number
  /** Answered within `HOUSE_METERS`, by the house or its street. */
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
    const s = by.get(row.country) ?? { country: row.country, asked: 0, house: 0, street: 0, sameAddress: 0, close: 0, worldwide: 0, known: 0, knownFound: 0 }
    by.set(row.country, s)
    s.asked++
    if (row.verdict === 'house') s.house++
    if (row.verdict === 'street') s.street++
    if (row.verdict !== 'house' && row.sameAddress) s.sameAddress++
    if (row.verdict === 'house' || row.close) s.close++
    if (row.worldwide === 'house') s.worldwide++
    if (dataHasHouse(row)) {
      s.known++
      if (row.verdict === 'house') s.knownFound++
    }
  }
  return [...by.values()].sort((a, b) => a.house / a.asked - b.house / b.asked)
}

/** The table of `/v1/reverse`, the country with the fewest right streets first; empty when none was asked. */
export function reverseMarkdown(rows: readonly RecallRow[]): string {
  const asked = rows.filter(row => row.reverse)
  if (!asked.length)
    return ''
  const by = Map.groupBy(asked, row => row.country)
  const right = (list: readonly RecallRow[], ...verdicts: Array<RecallRow['reverse']>): number => list.filter(row => verdicts.includes(row.reverse)).length
  const known = (list: readonly RecallRow[]): RecallRow[] => list.filter(row => dataHasHouse(row))
  const line = (name: string, list: readonly RecallRow[]): string => `| ${name} | ${list.length} | ${percent(right(list, 'house'), list.length)} | ${percent(list.filter(row => row.reverseAmong).length, list.length)} | ${percent(right(list, 'house', 'street'), list.length)} | ${percent(right(list, 'house', 'street', 'town'), list.length)} | ${percent(right(known(list), 'house', 'street'), known(list).length)} |`
  return `
## The address at a point

The same businesses' positions, asked of \`/v1/reverse\`. A position is where the business says it is, often inside its building or at its entrance on another street, so no service gets every one.

| Country | Asked | First answer is the house | The house is among five | First answer is on the street | Right town or postcode | On the street, where the open data has the house |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
${[...by].sort(([, a], [, b]) => right(a, 'house', 'street') / a.length - right(b, 'house', 'street') / b.length).map(([country, list]) => line(country, list)).join('\n')}
${line('All', asked)}
`
}

/** After how many letters the street shows, the slowest country first; empty when nothing was typed. */
export function typingMarkdown(rows: readonly RecallRow[]): string {
  const typed = rows.filter(row => row.letters !== undefined)
  if (!typed.length)
    return ''
  // Never shown counts as the longest, so a street missing from the data cannot make a country look quick.
  const median = (list: readonly RecallRow[]): number => list.map(row => row.letters ?? Infinity).sort((a, b) => a - b)[Math.ceil(list.length / 2) - 1]!
  const within = (list: readonly RecallRow[], most: number): string => percent(list.filter(row => row.letters != null && row.letters <= most).length, list.length)
  const line = (name: string, list: readonly RecallRow[]): string => `| ${name} | ${list.length} | ${Number.isFinite(median(list)) ? median(list) : 'never'} | ${within(list, 8)} | ${within(list, 12)} | ${within(list, 20)} | ${percent(list.filter(row => row.letters === null).length, list.length)} |`
  return `
## While it is typed

One in three of the addresses, typed into \`/v1/suggest\` a few letters at a time with the map 2 km away: after how many letters the street, or its house, is among the five suggestions.

| Country | Typed | Median letters | After 8 | After 12 | After 20 | Not even in full |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
${[...Map.groupBy(typed, row => row.country)].sort(([, a], [, b]) => median(b) - median(a)).map(([country, list]) => line(country, list)).join('\n')}
${line('All', typed)}
`
}

const percent = (part: number, whole: number): string => whole ? `${(100 * part / whole).toFixed(1)}%` : 'n/a'

export function recallMarkdown(rows: readonly RecallRow[], release: string): string {
  const summary = summarizeRecall(rows)
  return `# Real addresses found, release ${release}

Addresses businesses give of themselves (Overture places), asked of \`/v1/search\`. A house counts when an answer has its number within ${HOUSE_METERS} m. "Same address, > ${HOUSE_METERS} m" counts misses whose answer has the same house number, street and postcode farther away; they do not count as found.

| Country | Asked | House found | Street only | House or street within ${HOUSE_METERS} m | Same address, > ${HOUSE_METERS} m | House found without the country | The open data has the house | Of those, found |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${summary.map(s => `| ${s.country} | ${s.asked} | ${percent(s.house, s.asked)} | ${percent(s.street, s.asked)} | ${percent(s.close, s.asked)} | ${percent(s.sameAddress, s.asked)} | ${percent(s.worldwide, s.asked)} | ${percent(s.known, s.asked)} | ${percent(s.knownFound, s.known)} |`).join('\n')}

Searches the API could not answer in three tries: ${rows.flatMap(r => [r.verdict, r.worldwide]).filter(v => v === 'unanswered').length} of ${rows.length * 2}.
Answers given before all the data was read: ${rows.flatMap(r => [r.degraded, r.degradedWorldwide]).filter(Boolean).length}, ${rows.filter(r => r.degraded && r.verdict !== 'house').length} of them with the country and without the house.

Time in the street index, one search after another, in milliseconds:

| | Searches | Median | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| With the country ${engineTimes(rows.map(r => r.engineMs))}
| Without ${engineTimes(rows.map(r => r.engineMsWorldwide))}
${reverseMarkdown(rows)}${typingMarkdown(rows)}`
}
