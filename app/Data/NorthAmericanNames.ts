/**
 * What the registers of the United States and Canada write into the wrong
 * column (#307). Every source of the two countries passes through here, since
 * the same county's rows reach us through more than one of them.
 *
 *   - The house number again before the street: `712068 Range Road 74` at
 *     712068, on 31,000 rows. A street that begins with the number by chance
 *     keeps it: 200 Street NW, 500 West Street, 100 Mile House Road.
 *     A star behind the name (`CR 1515*`) is a note to someone else, and so is
 *     the village in `North St(GREENWICH)`. `State Highway Highway 86` is one.
 *   - The kind of unit before the street, on 28,852 rows of Boone County,
 *     Missouri: `APT ROLLINS Road` (#428). Elsewhere streets are called so:
 *     Virginia's Suite Life Circle.
 *   - A block of Carrollton, Texas, for a house: `Block Luna Road` (#430). It
 *     becomes the unnamed road staging leaves out.
 *   - A label behind the street (#436): the unit in `Swanner Rd Rm 9` and
 *     `Camping Loop Road Site B14`, which goes to its own column, the county's
 *     number of an Arkansas road (`Albany Road WC 3248`), `Jackson Road Cell
 *     Tower`, and in Mississippi the town: `Aqua Drive Iuka`.
 *   - A word of the register's own around the name (#477): `Vz County Road 3501`,
 *     `Bilter Road Part`, `Null Konklin Rd`.
 *     A dash before it is none either: Calgary's `- 54th Avenue S.E.`.
 *   - `520 -1/2` and `13759 -A` for 520 1/2 and 13759 A (17,000 rows).
 *   - A town with its state, its ZIP code, a remark or a stray mark:
 *     `SILVER CITY, NM`, `MIDKIFF 79755`, `DRAPER CITY (SL CO)`, `HOLLISTER,`.
 *     A town that is only a ZIP code or a survey code (`1-WS-2`) is none, and
 *     the row takes the post town of its ZIP code. `BR0WNSBORO` has a zero for
 *     its letter.
 *   - A word that says there is no town (#366): `COUNTY` on 16,293 rows of
 *     Wyoming, `RURAL` on 7,521 of Mississippi, `unknown`, `N/A`, `UNINC DOUG`,
 *     `Unorganized Territory 2`, `District 10`, and a county's own number for
 *     its towns: `03` is Carroll, Iowa.
 *   - A county where the town of the mail belongs: `DENTON COUNTY` on 67,942
 *     rows, `TARRANT COUNTY` on 23,948. No post office is called so, and the
 *     row takes the one of its ZIP code. Juneau is the `City and Borough of Juneau`.
 *   - What nobody writes for a town (#374): the post office's building
 *     (`Maricopa Carrier Annex`, `Scottsdale Airpark`, on 154,000 rows of
 *     Arizona) or a dispatcher's code (`ATL` on 185,841 of Georgia), which
 *     give way to the town of the ZIP code; the state behind it without a comma
 *     (`ALEXANDRIA KY`, 150,000 rows); the Census Bureau's `Manchester CDP`,
 *     `VAIL AREA`. `Mclean` and `OFALLON` are McLean and O'Fallon.
 */

/** Words that belong to a number before them, so the two are the street's name. */
const NUMBERED = 'AVE?|AVENUE|ST|STREET|RD|ROAD|CT|COURT|PL|PLACE|LN|LANE|DR|DRIVE|TER|TERRACE|CIR|CIRCLE|CRES|CRESCENT|WAY|LOOP|BLVD|BOULEVARD|TRAIL|TRL|MILE|MILES|SIDEROAD|LINE|CONCESSION|OAKS|ACRES|ACRE'
const SIDE = 'N|S|E|W|NE|NW|SE|SW|NORTH|SOUTH|EAST|WEST'

const UNIT_KIND = '^(?:apt|ste|suite|rm|trlr|lot|unit|bldg)\\.? +(\\S+ +\\S.*)$'
/** Carrollton in Texas lists its blocks among its houses: `Block Luna Road` (#430). Elsewhere it is a name: Block Island Road. */
const CARROLLTON_LOCALITY = '(^| )carrollton($|[, ]+(tx|texas|\\d{5})\\b)'
const BLOCK_STREET = '^(?:(?:north|south|east|west|[nsew]) +)?block +\\S'
/** `Block Road` is a road called Block, there too. */
const BLOCK_ROAD = `^(?:(?:north|south|east|west|[nsew]) +)?block +(${NUMBERED})\\.?$`
/** A row there may say it has no town, and then its place tells. */
const IN_CARROLLTON = `(locality IS NULL OR regexp_matches(trim(locality), '^(?:not stated|unknown|)$', 'i')) AND lat BETWEEN 32.92 AND 33.04 AND lon BETWEEN -96.96 AND -96.84`
const CARROLLTON = `region = 'TX' AND (coalesce(regexp_matches(trim(locality), '${CARROLLTON_LOCALITY}', 'i'), false) OR (${IN_CARROLLTON}))`
const isBlock = (expr: string): string => `${CARROLLTON} AND regexp_matches(${expr}, '${BLOCK_STREET}', 'i') AND NOT regexp_matches(${expr}, '${BLOCK_ROAD}', 'i')`
const BLOCK = isBlock('street')
/** Missouri's saint. */
const SAINTE = '^ste\\.? +(genevieve|marie|anne)\\b'

/** Boone County's `Apt A` and `Ste Artist` name no street: `Lot Dr` does. */
const ONLY_UNIT = `region = 'MO' AND regexp_matches(street, '^(?:apt|ste|suite|rm|trlr|lot|unit|bldg)\\.? +\\S+$', 'i') AND NOT regexp_matches(street, ' (?:${NUMBERED})\\.?$', 'i') AND NOT regexp_matches(street, '${SAINTE}', 'i')`

const UNIT_KIND_RE = new RegExp(UNIT_KIND, 'i')
const SAINTE_RE = new RegExp(SAINTE, 'i')
const CARROLLTON_RE = new RegExp(CARROLLTON_LOCALITY, 'i')
const BLOCK_STREET_RE = new RegExp(BLOCK_STREET, 'i')
const BLOCK_ROAD_RE = new RegExp(BLOCK_ROAD, 'i')

/**
 * Strip a Boone County unit-kind prefix (`Apt`, `Ste`, `Rm`, `Trlr`, `Lot`,
 * `Unit`, `Bldg`) from a Missouri street name, leaving `Ste Genevieve` and
 * every other state untouched (#428).
 */
export function stripMissouriUnitKind(street: string, region: string): string {
  if (region.toUpperCase() !== 'MO' || SAINTE_RE.test(street))
    return street
  const match = UNIT_KIND_RE.exec(street)
  return match ? match[1]! : street
}

/** Whether a Texas row names a Carrollton block placeholder (`Block Luna Road`, #430). */
export function isCarrolltonBlock(street: string, region: string, locality: string): boolean {
  return region.toUpperCase() === 'TX' && CARROLLTON_RE.test(locality.trim()) && BLOCK_STREET_RE.test(street.trim()) && !BLOCK_ROAD_RE.test(street.trim())
}

const stripMoSql = (expr: string): string =>
  `CASE WHEN region = 'MO' AND regexp_matches(${expr}, '${UNIT_KIND}', 'i') AND NOT regexp_matches(${expr}, '${SAINTE}', 'i') THEN regexp_extract(${expr}, '${UNIT_KIND}', 1, 'i') ELSE ${expr} END`

const carrolltonBlockSql = (expr: string): string =>
  `CASE WHEN ${isBlock(expr)} THEN 'Unnamed Road' ELSE ${expr} END`

/** What the name of a street ends with: its type, a side or a number. A label stands behind one of them. */
const STREET_END = `(?:${NUMBERED}|PKWY|PARKWAY|PIKE|HWY|HIGHWAY|SQ|SQUARE|PLZ|PLAZA|AV|BL|CV|COVE|PW|WY|TR|CI|AL|ALY|ALLEY|BROADWAY|${SIDE}|\\d+)\\.?`
const VALUE = '#?(?:[A-Z]{0,3}-?\\d+[A-Z]?|[A-Z])'
/** A unit's label by itself. */
const BARE_UNIT = 'REAR|GARAG|LAUNDRY(?: ROOM)?|HANGAR|OFFICE|LIFT STATION'
const UNIT = `(?:APT|UNIT|STE|SUITE|BLDG|LOT|SITE|RM|CAMPER|LIFT STATION|POOLHOUSE|OFFICE|TRLR) ${VALUE}|BLDG [A-Z]{2}|HANGAR (?:${VALUE}|[A-Z]{1,3}(?:-\\d+)?)|${BARE_UNIT}`
/** Labels one register uses, by its state: elsewhere they may be the street's name. */
const UNIT_IN: Readonly<Record<string, string>> = { CA: `(?:SP|CND) ${VALUE}`, FL: 'ACC \\d+', WY: 'SHOP|TRLR|TRAILER|HOUSE \\d+' }
/** Labels that are no unit. */
const REMARK_IN: Readonly<Record<string, string>> = { AR: 'WC \\d+', IL: 'PM|BARN|METER|PART|ROW|[1-9]M', TN: 'CELL TOWER' }

/** Behind the street's type, or after a comma or a number sign, which set a label off by themselves: `Paseo Del Pueblo Norte, Unit 4`, `Pacific St #Bldg G`. */
const behind = (label: string): string => `^(.*\\S ${STREET_END} |.*\\S, |.*\\S,? #)(${label})$`
const labelled = (label: string, state?: string): string => `${state ? `region = '${state}' AND ` : ''}number IS NOT NULL AND regexp_matches(street, '${behind(label)}', 'i')`
const UNITS: ReadonlyArray<[label: string, state?: string]> = [[UNIT], ...Object.entries(UNIT_IN).map(([state, label]): [string, string] => [label, state])]
const LABELS = [...UNITS, ...Object.entries(REMARK_IN).map(([state, label]): [string, string] => [label, state])]
/**
 * Words around a street's name that are no part of it, on roads without houses too (#477): the county before the Census
 * Bureau's name of a road (`Vz County Road 3501` in Van Zandt County, also `Vz Co Rd 1104`, `Rs Counrt Road 2370` and `Vz 4811`), Fox Island's and California Pines' letters
 * behind theirs, Madera County's empty field (`Null Konklin Rd`, `Null Avenue 14 1/2 Null`), and Washington County's own number of a road
 * without a type (`Tyree Mountain WC 14`, #436). `Null Road` is a road.
 */
const AROUND: ReadonlyArray<[state: string, pattern: string, road?: string]> = [
  ['TX', '^(?:VZ|RS) (?:(?:COUNTY|COUNRT|CO) (?:ROAD|RD) ?|CR )?(\\d.*)$', 'County Road'],
  ['TX', '^(?:VZ|RS) (?:COUNTY|CO) (?:PRIVATE|PRV|PVT) (?:ROAD|RD) (\\d.*)$', 'Private Road'],
  ['CA', '^NULL (\\S+ \\S.*?)(?: NULL)?$'],
  ['AR', '^(\\S.*) WC \\d+$'],
  ['AR', `^(.*\\S ${STREET_END}) NULL$`],
  ['WA', `^(.*\\S ${STREET_END}) FI$`],
  ['CA', `^(.*\\S ${STREET_END}) CP$`],
]
/** What a road goes on as, shortened in ways nobody reads (#477): the Census Bureau's `Franklin St Exd`, `Love Loop Spr` and `Cll Seis`, Canada's `Park Street EXTEN`. A `Spr` behind a name may be a spring (`Cold Spr`). */
const GOES_ON: ReadonlyArray<[country: 'US' | 'CA', pattern: string, word: string]> = [
  ['US', '^(.*\\S )EXD$', 'Extended'],
  ['US', '^(.*\\S )EXN$', 'Extension'],
  ['US', `^(.*\\S ${STREET_END} )SPR$`, 'Spur'],
  ['CA', '^(.*\\S )EXTEN$', 'Extension'],
]
const goesOn = (country: 'US' | 'CA'): string => GOES_ON.filter(([where]) => where === country).map(([, pattern, word]) =>
  `WHEN regexp_matches(street, '${pattern}', 'i') THEN regexp_extract(street, '${pattern}', 1, 'i') || CASE WHEN street = upper(street) THEN '${word.toUpperCase()}' ELSE '${word}' END`).join('\n    ')
/** The town again behind a Mississippi street. */
const TOWN_AGAIN = `region = 'MS' AND length(locality) >= 4 AND ends_with(upper(street), ' ' || regexp_replace(upper(locality), ' (CITY|TOWN)$', ''))
      AND regexp_matches(left(street, length(street) - length(regexp_replace(locality, ' (CITY|TOWN)$', '', 'i')) - 1), '\\S (?:${NUMBERED})\\.?$', 'i')`

const rest = 'trim(substr(street, length(number) + 2))'
const streetIn = (country: 'US' | 'CA'): string => `CASE WHEN length(number) >= 3 AND starts_with(street, number || ' ')
      AND regexp_matches(${rest}, '^\\p{L}\\S* +\\S')
      AND NOT regexp_matches(${rest}, '^(${NUMBERED})\\b|^(${SIDE}) \\S+$', 'i')
    THEN ${carrolltonBlockSql(stripMoSql(rest))}
    WHEN region = 'MO' AND regexp_matches(street, '${UNIT_KIND}', 'i') AND NOT regexp_matches(street, '${SAINTE}', 'i') THEN regexp_extract(street, '${UNIT_KIND}', 1, 'i')
    WHEN (${ONLY_UNIT}) OR ${BLOCK} THEN 'Unnamed Road'
    ${LABELS.map(([label, state]) => `WHEN ${labelled(label, state)} THEN rtrim(regexp_extract(street, '${behind(label)}', 1, 'i'), ' ,#')`).join('\n    ')}
    ${AROUND.map(([state, pattern, road]) => `WHEN region = '${state}' AND regexp_matches(street, '${pattern}', 'i') THEN ${road ? `'${road} ' || ` : ''}regexp_extract(street, '${pattern}', 1, 'i')`).join('\n    ')}
    WHEN regexp_matches(street, '^- *\\S') THEN ltrim(street, '- ')
    ${goesOn(country)}${country === 'US' ? `
    WHEN regexp_matches(street, '^(?:[NSEW] )?Cll \\S') THEN replace(street, 'Cll ', 'Calle ')` : ''}
    WHEN ${TOWN_AGAIN} THEN left(street, length(street) - length(regexp_replace(locality, ' (CITY|TOWN)$', '', 'i')) - 1)
    WHEN ends_with(street, '*') THEN rtrim(street, '* ')
    WHEN regexp_matches(street, '\\S\\([A-Z .]+\\)$') THEN regexp_replace(street, '\\([A-Z .]+\\)$', '')
    WHEN regexp_matches(street, '\\b(highway|hwy) (highway|hwy) \\d', 'i') THEN regexp_replace(street, '\\b(highway|hwy) (highway|hwy) ', 'Highway ', 'i') ELSE street END AS street`

/** The unit behind the street, where the row has none of its own. */
const UNIT_COLUMN = `CASE ${UNITS.map(([label, state]) => `WHEN unit IS NULL AND ${labelled(label, state)} THEN upper(regexp_extract(street, '${behind(label)}', 2, 'i'))`).join(' ')} ELSE unit END AS unit`

const NUMBER = `CASE WHEN number LIKE '% -%' THEN regexp_replace(number, '^(\\d+) -([A-Z]|\\d/\\d)$', '\\1 \\2') ELSE number END AS number`

/** What stands in a town's column for an address outside of any, or for a town the register knows by a code. */
const NO_TOWN = '^(unknown|none|n/?a|usa?|county( [ns]?[ew]?)?|rural|no town|out of area|<?null>?|(un?i*)?incorporated|uninc\\w*( \\w+)?|unorgani[sz]ed( territory.*)?|district \\d+|\\d{3}xx|\\d{1,4}|\\d{6,}|pl|ok|pg|tx|altu|atl|avl|pra|rgc|wilm|wmat)$'

const COUNTY = '\\S (county|co|cnty|cnt|parish)\\.?$'

/** A building of the post office. No town is called so. */
const POST_BUILDING = '\\S (annex|airpark)$'

/** `col` ends with its row's state. In Colorado that is a county: `LAKE CO`. */
const endsWithState = (col: string): string => `region <> 'CO' AND length(region) = 2 AND length(trim(${col})) > 4 AND ends_with(upper(trim(${col})), ' ' || upper(region))`

/** `col` as the name of a town in the United States, or NULL. */
function town(col: 'locality' | 'postal_city'): string {
  const none = col === 'postal_city' ? `${NO_TOWN}|${COUNTY}|${POST_BUILDING}` : `${NO_TOWN}|${POST_BUILDING}`
  const steps: Array<[pattern: string, replacement: string]> = [
    ['^\\d{5}(-\\d{4})?$|^\\d-[A-Z]{2}-\\d+$', ''],
    ['^([^(]+?) *\\(.*$', '\\1'],
    [' ESTAT\\*$', ' ESTATES'],
    ['(\\p{L}), ?[A-Z][A-Za-z]$', '\\1'],
    ['^Unincorporated (.+ County)$', '\\1'],
    ['^(?:CITY AND BOROUGH OF|City and Borough of) (.+)$', '\\1'],
    ['(\\S) (?:CO|CNTY|CNT)$', '\\1 COUNTY'],
    ['(\\S) (?:Co|Cnty|Cnt)$', '\\1 County'],
    ['(\\p{L})( \\d{5}|,)$', '\\1'],
    ['(\\S) (?:CDP|AREA|UNINCORPORATED|Unincorporated|BORO|Boro|RURAL|Rural)$', '\\1'],
    // `Vail Area`, but not Alaska's `Chugach Census Area`.
    ['([^sS]|[^uU][sS]) Area$', '\\1'],
    ['^(?:OFALLON|Ofallon|O Fallon|O FALLON)$', 'O\'\'FALLON'],
    ['(\\p{Lu})0(\\p{Lu}|$)', '\\1O\\2'],
    ['(\\p{Ll})0(\\p{Ll}|$)', '\\1o\\2'],
  ]
  const cleaned = steps.reduce((sql, [pattern, replacement]) => `regexp_replace(${sql}, '${pattern}', '${replacement}')`, `CASE WHEN ${endsWithState(col)} THEN rtrim(left(trim(${col}), -3), ',. ') WHEN regexp_matches(${col}, '^Mc\\p{Ll}{3}') THEN upper(${col}) ELSE trim(${col}) END`)
  // A row's own state alone is no town: `IN`, Indiana.
  return `CASE WHEN regexp_matches(trim(${col}), '${none}', 'i') OR (length(region) = 2 AND upper(trim(${col})) = upper(region)) THEN NULL WHEN regexp_matches(${col}, '[\\d(,*]|^Unincorporated .+ County$|^City and Borough of | (co|cnty|cnt|cdp|area|rural|unincorporated|boro)$|^mc\\p{L}{3}|^o ?fallon$', 'i') OR (${endsWithState(col)}) THEN nullif(${cleaned}, '') ELSE ${col} END AS ${col}`
}

/** The columns of a staged row to replace, for `SELECT * REPLACE (…)`; empty for every other country. */
export function northAmericanColumns(country: string): string[] {
  if (country === 'US')
    return [streetIn('US'), NUMBER, UNIT_COLUMN, town('locality'), town('postal_city')]
  return country === 'CA' ? [streetIn('CA')] : []
}
