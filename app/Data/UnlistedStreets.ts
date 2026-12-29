/**
 * Streets that only businesses name (#389, #390): in new neighbourhoods an
 * address register has no street yet, and in many towns it lacks some, while
 * businesses there give the street, a number and a point.
 *
 * Mexico's come from INEGI's directory (app/Data/MexicanBusinesses.ts), those of
 * the other countries in `COUNTRIES` from Overture's places (licence row S48,
 * app/Data/BusinessHouses.ts). Countries without any register take all their
 * streets from businesses instead (app/Data/sources/business-streets.ts, #323).
 *
 * Like the United States' step (app/Data/StreetGaps.ts, #270) it runs after the
 * address sources are staged and before conflation, and stages street-only
 * rows. The houses follow by themselves: businesses are joined to every known
 * street later in the build.
 *
 *   <build>/unlisted-streets/country=CC/streets.parquet      the streets, one row per point
 *   <build>/stage/country=CC/unlisted-streets.parquet        the same as staged rows
 *
 * **Known.** Both sources often write one street differently, so a street is
 * left out when the register has, whatever the kind (`Calle`, `Avenida`):
 * 1. the same name within about `NAME_CELL_KM`;
 * 2. a name within about `NEAR_CELL_KM` that holds all the words of the shorter
 *    of the two, a letter off or cut short: `Yavaros` and `Yabaros`, `Morelos`
 *    and `José María Morelos`, `Estanislao Ramírez R.`.
 * One such house is enough to leave the whole street out: a street missing
 * from a list is better than the same street in it twice.
 *
 * **People's own spelling.** Overture's addresses are typed by people, so there
 * a street is also left out when the town has one of its name, when a street
 * within about `ALIKE_CELL_KM` shares its telling word (`Primeiro de Maio` and
 * `1 de Maio`), or when the register has a house of the same number at the same
 * spot: that is another name of its street (app/Data/OtherNames.ts, #391).
 *
 * **Believed.** Two houses with different numbers in different places make a
 * street, as one business may name its neighbourhood for its street. In
 * INEGI's directory one is enough where the register has no street near.
 *
 * **Town.** The one of the nearest address, so the names are the register's.
 */

import type { StageReport } from './Staging'
import type { SourceMapping } from './sources'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalText } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { stageBusinessesSql } from './BusinessHouses'
import { duckdbExec, duckdbRows } from './duckdb'
import { MEXICAN_BUSINESSES_SOURCE } from './MexicanBusinesses'
import { mexicanStreetShown, mexicanStreetWords, namesMexicanStreet } from './MexicanStreets'
import { overturePlacesPath, poiSourceSlug } from './Pois'
import { freshWriter } from './sink'
import { SourceMappingError } from './sources'
import { assertCountry, meanSql, quoteSql, sha256File, stageCountry, stageDir, stagedFile, stageReportFile } from './Staging'

/** Bump when the streets change for the same input. */
export const UNLISTED_STREETS_VERSION = 7

/** The same name within about this distance is the same street. */
export const NAME_CELL_KM = 2
/** Nearly the same name within about this distance is the same street. */
export const NEAR_CELL_KM = 0.16
/** People's spelling of a street and the register's share a word within about this distance. */
export const ALIKE_CELL_KM = 0.5
/** The grid the register's towns are looked up in. */
const TOWN_CELL_KM = 0.5
/** Houses a street needs where the register has other streets around, and everywhere in people's own spelling. */
const HOUSES = 2
/** A house of the register this near, with the same number, is the business's own. */
const HOUSE_KM = 0.045
/** Of a name's houses, this share on another street makes it that street's other name. */
const ON_ANOTHER = 0.3

/** What a source's name of a street says: the words that tell it from others, whether it can be a street's own, and how it is shown. */
interface ReadName { words: string[], own: boolean, shown: string }

interface UnlistedSource {
  /** People type the addresses, so more is asked of a street (see above). */
  typed: boolean
  read: (street: string) => ReadName
}

/** Named places that are no street. */
const NO_STREET = /\b(?:poligono|pol ind|centro (?:comercial|commerciale|empresarial)|edificio|apdo|apartado|zona industriale?|parque (?:empresarial|industrial|comercial)|shopping|km)\b/
/** `Estrada Nacional` and `Strada Statale` without their number are any of them. */
const ANY_ROAD = /^(?:(?:calle|via|rua) )?(?:estrada|strada|carretera|carr|ctra) (?:nacional|municipal|general|numero|statale|provinciale|comunale|regionale?)$/
/** Words between and before names, and titles, in the languages of `COUNTRIES`. */
const SMALL = new Set('de da do das dos del della delle dei degli dell di d la las los le les el lo l i e y et a au aux du of the san santa santo sao sant saint sainte st ste sta sto dr dott dottor doutor doctor docteur eng ing engenheiro ingeniero prof professor profesor professore professeur gen general generale general mons padre pe don dom dona'.split(' '))

/** A name in Overture's places: a street's own when it says what kind of street it is, and shown with that word written out. */
export function typedStreet(country: string, street: string): ReadName {
  const profile = profileFor(country)!
  const kinds = new Set([...profile.streetTypes.values()].flatMap(kind => kind.split(' ')))
  const all = canonicalText(street, profile).split(' ').filter(Boolean)
  const words = all.filter(word => !kinds.has(word) && !SMALL.has(word))
  const [, first = '', rest = ''] = /^(\S+?)\.?\s+(.*)$/.exec(street.trim()) ?? []
  const kind = profile.streetTypes.get(foldText(first))
  const written = kind && country !== 'CA' ? profile.expansions.get(kind) : undefined
  return {
    words,
    own: !NO_STREET.test(foldText(street)) && !ANY_ROAD.test(foldText(street)) && all.some(word => kinds.has(word)) && words.some(word => word.length > 2),
    // `R. do Emigrante` is Rua do Emigrante; a word written in full keeps its accents.
    shown: written && foldText(first).length < foldText(written).length ? `${written.charAt(0).toUpperCase()}${written.slice(1)} ${rest}` : street.trim(),
  }
}

/**
 * The countries whose registers lack streets that businesses name, by a sample
 * of each (#390). Croatia's and Serbia's lack next to none: five streets each.
 */
const COUNTRIES: Readonly<Record<string, UnlistedSource>> = {
  MX: { typed: false, read: street => ({ words: mexicanStreetWords(street), own: namesMexicanStreet(street), shown: mexicanStreetShown(street) }) },
  ...Object.fromEntries(['CA', 'ES', 'IT', 'PT'].map(country => [country, { typed: true, read: (street: string) => typedStreet(country, street) }])),
}
export const hasUnlistedStreets = (country: string): boolean => country.toUpperCase() in COUNTRIES

/** Where a country's businesses come from: INEGI's directory or Overture's places. */
export const unlistedSourceSlug = (country: string): string => country.toUpperCase() === 'MX' ? MEXICAN_BUSINESSES_SOURCE : poiSourceSlug(country)

const VERSION_KEY = 'mapshq.unlisted_streets.version'

/** The staged rows' mapping. Not in `SOURCE_MAPPINGS`: it runs after them, as `TIGER_STREETS_MAPPING` does. */
export const UNLISTED_STREETS_MAPPING: SourceMapping = {
  name: 'unlisted-streets',
  providers: ['national', 'overture'],
  input: () => {
    throw new SourceMappingError('unlisted-streets stages the file findUnlistedStreets writes; pass it as input')
  },
  s3: false,
  inputColumns: { record: 'VARCHAR', street: 'VARCHAR', region: 'VARCHAR', district: 'VARCHAR', locality: 'VARCHAR', postal_city: 'VARCHAR', lat: 'DOUBLE', lon: 'DOUBLE' },
  sourceSlugs: country => hasUnlistedStreets(country) ? [{ pattern: 'businesses', slug: unlistedSourceSlug(country) }] : [],
  // INEGI's directory is dated by its download, Overture's places by their release.
  origin: country => unlistedSourceSlug(country) === MEXICAN_BUSINESSES_SOURCE ? 'inegi' : 'overture',
  checkSchemaVersion: (metadata) => {
    const version = metadata[VERSION_KEY]
    if (!version)
      throw new SourceMappingError('The unlisted streets have no version in their metadata; stage the file findUnlistedStreets writes')
    return version
  },
}

const streetsDir = (buildDir: string, country: string): string => join(buildDir, 'unlisted-streets', `country=${country}`)
export const unlistedStreetsFile = (buildDir: string, country: string): string => join(streetsDir(buildDir, country), 'streets.parquet')
const reportFile = (buildDir: string, country: string): string => join(streetsDir(buildDir, country), 'streets.json')

const cell = (km: number, lat: string, lon: string): string => `CAST(floor(${lat} / ${km / 111.32}) AS INTEGER) AS cy, CAST(floor(${lon} / ${km / 104}) AS INTEGER) AS cx`
const around = '(SELECT unnest([-1, 0, 1]) AS dy) dy, (SELECT unnest([-1, 0, 1]) AS dx) dx'
/** The houses of `from` with the cells of `km` around each. */
const spread = (from: string, columns: string, km: number): string => `(SELECT ${columns}, cy + dy AS cy, cx + dx AS cx FROM (SELECT ${columns}, ${cell(km, 'lat', 'lon')} FROM ${from}), ${around})`

/** The statements that write the streets only businesses name. */
export function unlistedStreetsSql(input: { addresses: string, businesses: string, names: string, out: string, version: string, typed: boolean }): string {
  const typed = input.typed
    ? `
-- The town has a street of this name elsewhere.
CREATE TEMP TABLE in_town AS SELECT DISTINCT key, locality, true AS in_town FROM r WHERE locality IS NOT NULL;
-- A street near shares its telling word: the longest of either opens as a word of the other does.
CREATE MACRO longest(words) AS list_reduce(words, lambda a, b: if(length(b) > length(a), b, a));
CREATE MACRO opens(words, word) AS length(word) > 2 AND len(list_filter(words, lambda w: length(w) > 2 AND left(w, 4) = left(word, 4))) > 0;
CREATE TEMP TABLE by_word AS SELECT DISTINCT words, longest(words) AS telling, ${cell(ALIKE_CELL_KM, 'lat', 'lon')} FROM r WHERE len(words) > 0;
CREATE TEMP TABLE told AS SELECT id, words, longest(words) AS telling, lat, lon FROM u;
CREATE TEMP TABLE alike AS SELECT DISTINCT q.id FROM ${spread('told', 'id, words, telling', ALIKE_CELL_KM)} q JOIN by_word b ON b.cy = q.cy AND b.cx = q.cx WHERE opens(q.words, b.telling) OR opens(b.words, q.telling);
-- The register has this very house on another street.
CREATE TEMP TABLE there AS SELECT DISTINCT q.id FROM ${spread('u', 'id, number', HOUSE_KM)} q
  JOIN (SELECT upper(replace(number, ' ', '')) AS number, ${cell(HOUSE_KM, 'lat', 'lon')} FROM ${input.addresses} WHERE number IS NOT NULL) h ON h.number = q.number AND h.cy = q.cy AND h.cx = q.cx;`
    : `
CREATE TEMP TABLE in_town AS SELECT '' AS key, '' AS locality, true AS in_town WHERE false;
CREATE TEMP TABLE alike AS SELECT 0::BIGINT AS id WHERE false;
CREATE TEMP TABLE there AS SELECT 0::BIGINT AS id WHERE false;`
  const believed = input.typed
    ? `count(DISTINCT number) >= ${HOUSES} AND count(DISTINCT (lat, lon)) >= ${HOUSES} AND NOT bool_or(alike) AND avg(there::INTEGER) < ${ON_ANOTHER} AND NOT bool_or(in_town)`
    : `(count(DISTINCT (number, lat, lon)) >= ${HOUSES} OR bool_or(alone))`
  return `
CREATE MACRO same_word(a, b) AS a = b OR CASE WHEN regexp_matches(a || b, '\\d') THEN false
  WHEN least(length(a), length(b)) IN (1, 3, 4) THEN starts_with(a, b) OR starts_with(b, a)
  WHEN least(length(a), length(b)) >= 5 THEN starts_with(a, b) OR starts_with(b, a) OR damerau_levenshtein(a, b) <= if(least(length(a), length(b)) >= 8, 2, 1)
  ELSE false END;
CREATE MACRO holds(longer, shorter) AS len(list_filter(shorter, lambda w: length(w) > 2 OR regexp_matches(w, '\\d'))) > 0
  AND len(list_filter(shorter, lambda w: len(list_filter(longer, lambda v: same_word(w, v))) = 0)) = 0;
CREATE TEMP TABLE k AS SELECT street, words, array_to_string(words, ' ') AS key, own, shown FROM read_json(${quoteSql(input.names)}, format = 'newline_delimited', columns = {street: 'VARCHAR', words: 'VARCHAR[]', own: 'BOOLEAN', shown: 'VARCHAR'});
CREATE TEMP TABLE r AS SELECT k.words, k.key, a.region, a.district, a.locality, a.postal_city, a.lat, a.lon FROM ${input.addresses} a JOIN k USING (street);
CREATE TEMP TABLE by_name AS SELECT DISTINCT key, ${cell(NAME_CELL_KM, 'lat', 'lon')} FROM r;
CREATE TEMP TABLE d AS
  SELECT row_number() OVER (ORDER BY h.street, h.number, h.lat, h.lon) AS id, k.shown AS street, h.number, k.words, k.key, h.lat, h.lon
  FROM (SELECT DISTINCT street, number, lat, lon FROM ${input.businesses}) h JOIN k USING (street) WHERE k.own;
-- What the register has under this very name nearby is left out first: that is most of it.
CREATE TEMP TABLE u AS SELECT * FROM d WHERE id NOT IN (SELECT q.id FROM ${spread('d', 'id, key', NAME_CELL_KM)} q SEMI JOIN by_name b ON b.key = q.key AND b.cy = q.cy AND b.cx = q.cx);
CREATE TEMP TABLE by_near AS SELECT DISTINCT words, ${cell(NEAR_CELL_KM, 'lat', 'lon')} FROM r;
CREATE TEMP TABLE near AS
  SELECT q.id, bool_or(holds(q.words, b.words) OR holds(b.words, q.words)) AS known
  FROM ${spread('u', 'id, words', NEAR_CELL_KM)} q JOIN by_near b ON b.cy = q.cy AND b.cx = q.cx
  GROUP BY q.id;${typed}
CREATE TEMP TABLE towns AS
  SELECT ${cell(NAME_CELL_KM, 'lat', 'lon')}, * EXCLUDE (ty, tx) FROM (
    SELECT ${cell(TOWN_CELL_KM, 'lat', 'lon').replace(' AS cy', ' AS ty').replace(' AS cx', ' AS tx')}, region, district, locality, postal_city, count(*) AS n, ${meanSql('lat')} AS lat, ${meanSql('lon')} AS lon FROM r WHERE locality IS NOT NULL GROUP BY ALL);
CREATE TEMP TABLE placed AS
  SELECT * REPLACE (coalesce(in_town, false) AS in_town) FROM (SELECT u.*, near.id IS NULL AS alone, coalesce(near.known, false) AS known, u.id IN (SELECT id FROM alike) AS alike, u.id IN (SELECT id FROM there) AS there, t.town, (t.town).locality AS locality
  FROM u LEFT JOIN near USING (id) JOIN (
    SELECT q.id, arg_min({region: b.region, district: b.district, locality: b.locality, postal_city: b.postal_city}, (pow(b.lat - q.lat, 2) + pow((b.lon - q.lon) * cos(radians(q.lat)), 2), -b.n, b.locality)) AS town
    FROM ${spread('u', 'id, lat, lon', NAME_CELL_KM)} q JOIN towns b ON b.cy = q.cy AND b.cx = q.cx GROUP BY q.id) t USING (id)) LEFT JOIN in_town USING (key, locality);
CREATE TEMP TABLE streets AS
  SELECT key, town, mode(street ORDER BY street) AS street, count(DISTINCT (number, lat, lon)) AS houses
  FROM placed GROUP BY ALL HAVING NOT bool_or(known) AND ${believed};
COPY (
  SELECT 'b-' || md5(s.key || '|' || p.lat || '|' || p.lon) AS record, s.street, s.town.region AS region, s.town.district AS district, s.town.locality AS locality, s.town.postal_city AS postal_city, p.lat, p.lon
  FROM (SELECT DISTINCT key, town, lat, lon FROM placed) p JOIN streets s ON s.key = p.key AND s.town IS NOT DISTINCT FROM p.town
  ORDER BY region, locality, s.street, p.lat, p.lon
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd, KV_METADATA {'${VERSION_KEY}': ${quoteSql(input.version)}});
COPY (SELECT (SELECT count(*) FROM d) AS houses, (SELECT count(*) FROM u) AS unknown, (SELECT count(*) FROM placed WHERE known OR alike OR there) AS written_otherwise, (SELECT count(*) FROM u) - (SELECT count(*) FROM placed) AS placeless,
  (SELECT count(*) FROM streets) AS streets, (SELECT coalesce(sum(houses), 0) FROM streets) AS gained) TO ${quoteSql(`${input.out}.counts.json`)} (FORMAT json);`
}

export interface UnlistedStreetsReport {
  unlistedStreetsVersion: number
  version: string
  /** What the step was made from: the staged address files and the businesses. */
  inputs: Record<string, string>
  /** Houses of the businesses; those on no street of that name nearby; those whose street the register writes otherwise; those with no town near. */
  houses: number
  unknown: number
  writtenOtherwise: number
  placeless: number
  /** Streets added, and the businesses' houses on them. */
  streets: number
  gained: number
  seconds: number
}

export interface UnlistedStreetsOptions {
  buildDir: string
  country: string
  /** Mexico: the snapshot of INEGI's directory. Elsewhere: the Overture release. */
  version: string
  /** Mexico: the Parquet `prepareMexicanBusinesses` writes. Elsewhere Overture's places, the release's own without it. */
  businesses?: string
}

/** The staged address files of a country, but this step's own. */
function addressFiles(buildDir: string, country: string): string[] {
  const dir = stageDir(buildDir, country)
  return existsSync(dir)
    ? [...new Bun.Glob('*.parquet').scanSync({ cwd: dir })].filter(file => file !== `${UNLISTED_STREETS_MAPPING.name}.parquet`).sort().map(file => join(dir, file))
    : []
}

async function inputsOf(options: UnlistedStreetsOptions): Promise<Record<string, string>> {
  const files = addressFiles(options.buildDir, options.country).map(file => [file.slice(options.buildDir.length + 1), file] as const)
  const hashes = await Promise.all(files.map(async ([name, file]) => [name, await sha256File(file)] as const))
  // A release of Overture's never changes, so its version says enough.
  const businesses = options.businesses && !options.businesses.startsWith('s3://') ? await sha256File(options.businesses) : options.version
  return Object.fromEntries([...hashes, ['businesses', businesses]])
}

function sourceOf(options: UnlistedStreetsOptions): UnlistedSource {
  const source = COUNTRIES[assertCountry(options.country)]
  if (!source)
    throw new Error(`${options.country} takes no streets from businesses beside its register`)
  return source
}

/** The streets already found from these very inputs, or null. */
export async function currentUnlistedStreets(options: UnlistedStreetsOptions): Promise<UnlistedStreetsReport | null> {
  const file = reportFile(options.buildDir, options.country)
  if (!existsSync(file) || !existsSync(unlistedStreetsFile(options.buildDir, options.country)))
    return null
  const report = await Bun.file(file).json() as UnlistedStreetsReport
  return report.unlistedStreetsVersion === UNLISTED_STREETS_VERSION && report.version === options.version && JSON.stringify(report.inputs) === JSON.stringify(await inputsOf(options))
    ? report
    : null
}

/** Writes `streets.parquet` from the businesses and the staged address rows. */
export async function findUnlistedStreets(options: UnlistedStreetsOptions): Promise<UnlistedStreetsReport> {
  const started = performance.now()
  const { buildDir, country, version } = options
  const { typed, read } = sourceOf(options)
  const files = addressFiles(buildDir, country)
  if (!files.length)
    throw new Error(`No staged addresses in ${stageDir(buildDir, country)}: stage them first`)
  const dir = streetsDir(buildDir, country)
  mkdirSync(dir, { recursive: true })
  const addresses = `read_parquet([${files.map(quoteSql).join(', ')}], union_by_name = true)`
  const out = unlistedStreetsFile(buildDir, country)
  const [tmp, names, staged] = [`${out}.tmp`, join(dir, 'names.tmp.ndjson'), join(dir, 'businesses.tmp.parquet')]
  try {
    let businesses: string
    if (typed) {
      const places = options.businesses ?? overturePlacesPath(version)
      await duckdbExec(stageBusinessesSql({ places, country, out: staged }), { s3: places.startsWith('s3://') })
      businesses = `read_parquet(${quoteSql(staged)})`
    }
    else {
      if (!options.businesses)
        throw new Error(`${country} needs the directory of businesses prepared first`)
      businesses = `(SELECT * FROM read_parquet(${quoteSql(options.businesses)}) WHERE reading = 0)`
    }
    // The fold is Bun's, never a SQL imitation of it.
    const writer = freshWriter(names)
    for await (const { street } of duckdbRows<{ street: string }>(`SELECT DISTINCT street FROM (SELECT street FROM ${addresses} UNION ALL SELECT street FROM ${businesses}) WHERE trim(street) <> ''`))
      writer.write(`${JSON.stringify({ street, ...read(street) })}\n`)
    await writer.end()
    await duckdbExec(unlistedStreetsSql({ addresses, businesses, names, out: tmp, version, typed }))
    const counts = await Bun.file(`${tmp}.counts.json`).json() as Record<'houses' | 'unknown' | 'written_otherwise' | 'placeless' | 'streets' | 'gained', number>
    renameSync(tmp, out)
    const report: UnlistedStreetsReport = {
      unlistedStreetsVersion: UNLISTED_STREETS_VERSION,
      version,
      inputs: await inputsOf(options),
      houses: Number(counts.houses),
      unknown: Number(counts.unknown),
      writtenOtherwise: Number(counts.written_otherwise),
      placeless: Number(counts.placeless),
      streets: Number(counts.streets),
      gained: Number(counts.gained),
      seconds: Math.round((performance.now() - started) / 1000),
    }
    await Bun.write(reportFile(buildDir, country), `${JSON.stringify(report, null, 2)}\n`)
    return report
  }
  finally {
    for (const file of [names, staged, tmp, `${tmp}.counts.json`]) rmSync(file, { force: true })
  }
}

/** Stages the streets as street-only rows, replacing an earlier run's when they changed. */
export async function stageUnlistedStreets(options: { buildDir: string, country: string, version: string, changed: boolean, blockedSlugs: readonly string[], knownSlugs?: ReadonlySet<string> }): Promise<StageReport> {
  const { buildDir, country, version } = options
  if (options.changed) {
    rmSync(stagedFile(buildDir, country, UNLISTED_STREETS_MAPPING.name), { force: true })
    rmSync(stageReportFile(buildDir, country, UNLISTED_STREETS_MAPPING.name), { force: true })
  }
  const { report } = await stageCountry({
    buildDir,
    mapping: UNLISTED_STREETS_MAPPING,
    country,
    version,
    input: unlistedStreetsFile(buildDir, country),
    blockedSlugs: options.blockedSlugs,
    ...(options.knownSlugs ? { knownSlugs: options.knownSlugs } : {}),
  })
  return report
}
