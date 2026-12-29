/**
 * Canadian business address lines with a leading dash (#426):
 *
 *   - `201-391 av Brochu`, `2005-928 Richards St`: unit before the house number,
 *     dropped so the second number is read as the house number.
 *   - `618 - 10 Street`, `17115 - 100th Avenue NW`, `618 - 10e Rue Ouest`,
 *     `120 - 1re Avenue Est`, `400 - Bayfield St`: house number before a numbered
 *     or named street, joined with a space so the street never starts with a dash.
 *   - `5-7 rue Principale`, `10-12B King St`: adjacent house range (difference 2
 *     or 4 on the same side), left untouched so the first number stays the house.
 *
 * Shared by DuckDB business staging (`BusinessHouses.ts`, `OtherNames.ts`,
 * `UnlistedStreets.ts`) and TypeScript POI address splitting (`Pois.ts`).
 */

const quoteSql = (value: string): string => `'${value.replaceAll('\'', '\'\'')}'`

/** A numbered street in English or French Canada (`10 Street`, `17 Ave SW`, `103a St`, `100th Avenue NW`, `10e Rue Ouest`, `1re Avenue Est`). */
const NUMBERED_STREET = String.raw`\d{1,3} ?[a-z]?(?:st|nd|rd|th|re|e)? (?:street|st|avenue|ave|av|rue|boulevard|blvd|boul|road|rd|drive|dr)\b\.?(?:$| ?[,;#(].*| (?:[ns]\.?[ew]?|[ewo]|no|so|north|south|east|west|northeast|northwest|southeast|southwest|nord|sud|est|ouest|unit|suite|ste|bldg)\b.*| \d.*)`

const houseDashStreet = (dash: string): string => `^(\\d{1,6}[a-z]?) ?${dash} ?(${NUMBERED_STREET})$`
const houseDashName = (dash: string): string => `^(\\d{1,6}[a-z]?) ?${dash} ?(\\p{L}{2}.*)$`
const twoNumbers = (dash: string): string => `^(\\d{1,6})[a-z]? ?${dash} ?(\\d{1,6})([a-z]? (?:\\p{L}.*|${NUMBERED_STREET}))$`

// Characters beyond ASCII are code points in DuckDB SQL: Bun writes `\u2013` literally, which DuckDB cannot read.
const SQL_DASH = String.raw`[-\x{2013}]`
const SQL_HOUSE_DASH_STREET = `(?i)${houseDashStreet(SQL_DASH)}`
const SQL_HOUSE_DASH_NAME = `(?i)${houseDashName(SQL_DASH)}`
const SQL_TWO_NUMBERS = `(?i)${twoNumbers(SQL_DASH)}`

const JS_DASH = '[-\\u2013]'
const JS_HOUSE_DASH_STREET = new RegExp(houseDashStreet(JS_DASH), 'iu')
const JS_HOUSE_DASH_NAME = new RegExp(houseDashName(JS_DASH), 'iu')
const JS_TWO_NUMBERS = new RegExp(twoNumbers(JS_DASH), 'iu')

/**
 * Normalize one Canadian business address line in TypeScript (matching
 * `canadianLineSql` rule for rule): drops a leading unit before a dash and
 * joins a house number with its numbered or named street behind a dash.
 */
export function normalizeCanadianLine(line: string): string {
  const trimmed = line.replace(/\s+/g, ' ').trim()
  const numbered = JS_HOUSE_DASH_STREET.exec(trimmed)
  if (numbered)
    return `${numbered[1]} ${numbered[2]}`
  const named = JS_HOUSE_DASH_NAME.exec(trimmed)
  if (named)
    return `${named[1]} ${named[2]}`
  const pair = JS_TWO_NUMBERS.exec(trimmed)
  if (pair) {
    const first = Number.parseInt(pair[1]!, 10)
    const second = Number.parseInt(pair[2]!, 10)
    if (second - first !== 2 && second - first !== 4)
      return `${pair[2]}${pair[3]}`
  }
  return trimmed
}

/**
 * DuckDB SQL expression normalizing a Canadian business address line (#426).
 * Mirrors `normalizeCanadianLine` using the exact same patterns.
 */
export function canadianLineSql(line: string): string {
  const part = (pattern: string, group: number): string => `regexp_extract(${line}, ${quoteSql(pattern)}, ${group})`
  const [first, second] = [1, 2].map(group => `TRY_CAST(${part(SQL_TWO_NUMBERS, group)} AS INT)`)
  return `CASE WHEN regexp_matches(${line}, ${quoteSql(SQL_HOUSE_DASH_STREET)}) THEN ${part(SQL_HOUSE_DASH_STREET, 1)} || ' ' || ${part(SQL_HOUSE_DASH_STREET, 2)}
        WHEN regexp_matches(${line}, ${quoteSql(SQL_HOUSE_DASH_NAME)}) THEN ${part(SQL_HOUSE_DASH_NAME, 1)} || ' ' || ${part(SQL_HOUSE_DASH_NAME, 2)}
        WHEN ${second} IS NOT NULL AND ${second} - ${first} NOT IN (2, 4) THEN ${part(SQL_TWO_NUMBERS, 2)} || ${part(SQL_TWO_NUMBERS, 3)}
        ELSE ${line} END`
}
