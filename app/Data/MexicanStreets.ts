/**
 * Mexico's streets that no address names (#389): in new neighbourhoods INEGI's
 * address register has no street yet, while its directory of businesses (#383,
 * app/Data/MexicanBusinesses.ts) has the street, a number and a point.
 *
 * Like the United States' step (app/Data/StreetGaps.ts, #270) it runs after the
 * address sources are staged and before conflation, and stages street-only
 * rows. The houses follow by themselves: the directory is joined to every
 * known street later in the build (app/Data/BusinessHouses.ts).
 *
 *   <build>/mx-streets/streets.parquet                   the streets, one row per point
 *   <build>/stage/country=MX/mx-denue-streets.parquet    the same as staged rows
 *
 * **Known.** Directory and register often write one street differently, so a
 * street is left out when the register has, whatever the kind (`Calle`, `Avenida`):
 * 1. the same name within about `NAME_CELL_KM`;
 * 2. a name within about `NEAR_CELL_KM` that holds all the words of the shorter
 *    of the two, a letter off or cut short: `Yavaros` and `Yabaros`, `Morelos`
 *    and `José María Morelos`, `Estanislao Ramírez R.`.
 * One such house is enough to leave the whole street out: a street missing
 * from a list is better than the same street in it twice.
 *
 * **Believed.** A street among others the register does have needs two houses,
 * as one establishment may name its neighbourhood for its street. Where the
 * register has no street near, one is enough.
 *
 * **Town.** The one of the nearest address, so the names are the register's.
 */

import type { StageReport } from './Staging'
import type { SourceMapping } from './sources'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from '../Search/normalize'
import { duckdbExec, duckdbRows } from './duckdb'
import { MEXICAN_BUSINESSES_SOURCE } from './MexicanBusinesses'
import { freshWriter } from './sink'
import { SourceMappingError } from './sources'
import { quoteSql, sha256File, stageCountry, stageDir, stagedFile, stageReportFile } from './Staging'

/** Bump when the streets change for the same input. */
export const MEXICAN_STREETS_VERSION = 1

/** The same name within about this distance is the same street. */
export const NAME_CELL_KM = 2
/** Nearly the same name within about this distance is the same street. */
export const NEAR_CELL_KM = 0.16
/** The grid the register's towns are looked up in. */
const TOWN_CELL_KM = 0.5
/** Houses a street needs where the register has other streets around. */
const HOUSES = 2

const VERSION_KEY = 'mx_streets_version'

/** The staged rows' mapping. Not in `SOURCE_MAPPINGS`: it runs after them, as `TIGER_STREETS_MAPPING` does. */
export const MEXICAN_STREETS_MAPPING: SourceMapping = {
  name: 'mx-denue-streets',
  providers: ['national'],
  slugs: [MEXICAN_BUSINESSES_SOURCE],
  input: () => {
    throw new SourceMappingError('mx-denue-streets stages the file findMexicanStreets writes; pass it as input')
  },
  s3: false,
  inputColumns: { record: 'VARCHAR', street: 'VARCHAR', region: 'VARCHAR', district: 'VARCHAR', locality: 'VARCHAR', postal_city: 'VARCHAR', lat: 'DOUBLE', lon: 'DOUBLE' },
  sourceSlugs: country => country.toUpperCase() === 'MX' ? [{ pattern: MEXICAN_BUSINESSES_SOURCE, slug: MEXICAN_BUSINESSES_SOURCE }] : [],
  checkSchemaVersion: (metadata) => {
    const version = metadata[VERSION_KEY]
    if (!version)
      throw new SourceMappingError('Mexico\'s streets have no version in their metadata; stage the file findMexicanStreets writes')
    return version
  },
}

const streetsDir = (buildDir: string): string => join(buildDir, 'mx-streets')
export const mexicanStreetsFile = (buildDir: string): string => join(streetsDir(buildDir), 'streets.parquet')
const reportFile = (buildDir: string): string => join(streetsDir(buildDir), 'streets.json')

const set = (words: string): ReadonlySet<string> => new Set(words.split(' '))
/** Kinds of street, sides and titles: one source writes them, the other does not. */
const LOOSE = set('calle c avenida av ave boulevard blvd blvrd blv boulevar bulevar bulevard calzada calz privada priv pda prolongacion prol carretera carr camino andador and cerrada cda callejon cjon circuito retorno ampliacion autopista periferico viaducto libramiento norte nte sur oriente ote poniente pte esquina entre de del la las los el y o a en general gral licenciado lic doctor dr profesor profesora prof ingeniero ing coronel cnel capitan cap presidente pdte don')
/** A kind before the kind: `CALLE CARRETERA FEDERAL 45`, `AVENIDA AV MULTIPARQUE`. Paseos and circuits are part of the name (`Calle Paseo de los Nogales`). */
const TWO_KINDS = /^(?:calle|avenida|boulevard|carretera(?= carr)|privada(?= p(?:riv|da))) (?=(av|avenida|blvr?d|boulevard?|bulevar|calzada|carretera|libramiento|periferico|privada|carr|priv|pda|prolongacion|andador|callejon|cerrada)\.? \S)/i
const WRITTEN_OUT: Readonly<Record<string, string>> = { av: 'AVENIDA', blvd: 'BOULEVARD', blvrd: 'BOULEVARD', boulevar: 'BOULEVARD', bulevar: 'BOULEVARD', carr: 'CARRETERA', priv: 'PRIVADA', pda: 'PRIVADA' }
/** Short forms no first letters give away. */
const SHORT: Readonly<Record<string, string>> = { ma: 'maria', fco: 'francisco', gpe: 'guadalupe', sn: 'san', sta: 'santa', sto: 'santo' }
const CARDINALS = 'uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve treinta'.split(' ')
/** `Primera` and `1`; `Décima Primera` and `11`. */
const ORDINALS: Readonly<Record<string, number>> = { primera: 1, primer: 1, primero: 1, segunda: 2, segundo: 2, tercera: 3, tercer: 3, tercero: 3, cuarta: 4, cuarto: 4, quinta: 5, quinto: 5, sexta: 6, sexto: 6, septima: 7, septimo: 7, octava: 8, octavo: 8, novena: 9, noveno: 9, decima: 10, decimo: 10 }
/** What an establishment gives when it lies on no street with a name. */
const NO_STREET = /^(?:area|local|manzana|mza?|lote|lt|zona|interior|acceso|conocid[oa]|domicilio|kilometro|km|plaza comercial|centro comercial|mercado|estacionamiento|pasillo|unidad habitacional|sin|ningun[oa]?|rasgo)\b/

/** The words that tell a street from another, without kind, side and title: `Av. Lic. Benito Juárez Sur` is `benito juarez`. */
export function mexicanStreetWords(street: string): string[] {
  const out: string[] = []
  let ten = false
  for (const word of foldText(street).split(' ')) {
    if (!word || LOOSE.has(word))
      continue
    const n = ORDINALS[word] ?? (CARDINALS.indexOf(word) + 1 || undefined)
    // `Décima Primera` is one number.
    if (ten && n && ORDINALS[word] && n < 10)
      out[out.length - 1] = String(10 + n)
    else
      // `11A. Sur` and `1RA` are the eleventh and the first; `5B` is a street of its own.
      out.push(n ? String(n) : SHORT[word] ?? word.replace(/^(\d+)(?:a|o|ra|ro|da|do|ta|to)$/, '$1'))
    ten = n === 10 && word !== 'diez'
  }
  return out
}

/** The name to show: without a second kind before its own. */
export function mexicanStreetShown(street: string): string {
  const own = TWO_KINDS.exec(street.normalize('NFD').replace(/\p{M}/gu, ''))?.[1]?.toLowerCase()
  if (!own)
    return street
  const [, kind = '', rest = ''] = /^\S+ (\S+) (.*)$/.exec(street) ?? []
  return `${WRITTEN_OUT[own] ?? kind} ${rest}`
}

/** Whether a written name can be a street's own. */
export const namesMexicanStreet = (street: string): boolean =>
  !NO_STREET.test(foldText(street).replace(/^(?:calle|avenida|boulevard|privada|andador|prolongacion) /, '')) && mexicanStreetWords(street).some(word => word.length > 2 || /\d/.test(word))

const cell = (km: number, lat: string, lon: string): string => `CAST(floor(${lat} / ${km / 111.32}) AS INTEGER) AS cy, CAST(floor(${lon} / ${km / 104}) AS INTEGER) AS cx`
const around = '(SELECT unnest([-1, 0, 1]) AS dy) dy, (SELECT unnest([-1, 0, 1]) AS dx) dx'

/** The statements that write the directory's streets the register does not have. */
export function mexicanStreetsSql(input: { addresses: string, directory: string, names: string, out: string, version: string }): string {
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
  FROM (SELECT DISTINCT street, number, lat, lon FROM read_parquet(${quoteSql(input.directory)}) WHERE reading = 0) h JOIN k USING (street) WHERE k.own;
-- What the register has under this very name nearby is left out first: that is most of it.
CREATE TEMP TABLE u AS SELECT * FROM d WHERE id NOT IN (
  SELECT q.id FROM (SELECT id, key, cy + dy AS cy, cx + dx AS cx FROM (SELECT id, key, ${cell(NAME_CELL_KM, 'lat', 'lon')} FROM d), ${around}) q SEMI JOIN by_name b ON b.key = q.key AND b.cy = q.cy AND b.cx = q.cx);
CREATE TEMP TABLE by_near AS SELECT DISTINCT words, ${cell(NEAR_CELL_KM, 'lat', 'lon')} FROM r;
CREATE TEMP TABLE near AS
  SELECT q.id, bool_or(holds(q.words, b.words) OR holds(b.words, q.words)) AS known
  FROM (SELECT id, words, cy + dy AS cy, cx + dx AS cx FROM (SELECT id, words, ${cell(NEAR_CELL_KM, 'lat', 'lon')} FROM u), ${around}) q JOIN by_near b ON b.cy = q.cy AND b.cx = q.cx
  GROUP BY q.id;
CREATE TEMP TABLE towns AS
  SELECT ${cell(NAME_CELL_KM, 'lat', 'lon')}, * EXCLUDE (ty, tx) FROM (
    SELECT ${cell(TOWN_CELL_KM, 'lat', 'lon').replace(' AS cy', ' AS ty').replace(' AS cx', ' AS tx')}, region, district, locality, postal_city, count(*) AS n, avg(lat) AS lat, avg(lon) AS lon FROM r WHERE locality IS NOT NULL GROUP BY ALL);
CREATE TEMP TABLE placed AS
  SELECT u.*, near.id IS NULL AS alone, coalesce(near.known, false) AS known, t.town
  FROM u LEFT JOIN near USING (id) JOIN (
    SELECT q.id, arg_min({region: b.region, district: b.district, locality: b.locality, postal_city: b.postal_city}, (pow(b.lat - q.lat, 2) + pow((b.lon - q.lon) * cos(radians(q.lat)), 2), -b.n)) AS town
    FROM (SELECT id, lat, lon, cy + dy AS cy, cx + dx AS cx FROM (SELECT id, lat, lon, ${cell(NAME_CELL_KM, 'lat', 'lon')} FROM u), ${around}) q JOIN towns b ON b.cy = q.cy AND b.cx = q.cx GROUP BY q.id) t USING (id);
CREATE TEMP TABLE streets AS
  SELECT key, town, mode(street ORDER BY street) AS street, count(DISTINCT (number, lat, lon)) AS houses
  FROM placed GROUP BY ALL HAVING NOT bool_or(known) AND (count(DISTINCT (number, lat, lon)) >= ${HOUSES} OR bool_or(alone));
COPY (
  SELECT 'mx-' || md5(s.key || '|' || p.lat || '|' || p.lon) AS record, s.street, s.town.region AS region, s.town.district AS district, s.town.locality AS locality, s.town.postal_city AS postal_city, p.lat, p.lon
  FROM (SELECT DISTINCT key, town, lat, lon FROM placed) p JOIN streets s ON s.key = p.key AND s.town IS NOT DISTINCT FROM p.town
  ORDER BY region, locality, s.street, p.lat, p.lon
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd, KV_METADATA {${VERSION_KEY}: ${quoteSql(input.version)}});
COPY (SELECT (SELECT count(*) FROM d) AS houses, (SELECT count(*) FROM u) AS unknown, (SELECT count(*) FROM near WHERE known) AS written_otherwise, (SELECT count(*) FROM u) - (SELECT count(*) FROM placed) AS placeless,
  (SELECT count(*) FROM streets) AS streets, (SELECT coalesce(sum(houses), 0) FROM streets) AS gained) TO ${quoteSql(`${input.out}.counts.json`)} (FORMAT json);`
}

export interface MexicanStreetsReport {
  mexicanStreetsVersion: number
  version: string
  /** What the step was made from: the staged address files and the directory. */
  inputs: Record<string, string>
  /** Houses of the directory; those on no street of that name nearby; those whose street the register writes otherwise; those with no town near. */
  houses: number
  unknown: number
  writtenOtherwise: number
  placeless: number
  /** Streets added, and the directory's houses on them. */
  streets: number
  gained: number
  seconds: number
}

export interface MexicanStreetsOptions {
  buildDir: string
  /** The Parquet `prepareMexicanBusinesses` writes, and its snapshot. */
  directory: string
  version: string
}

/** The staged address files of Mexico, but this step's own. */
function addressFiles(buildDir: string): string[] {
  const dir = stageDir(buildDir, 'MX')
  return existsSync(dir)
    ? [...new Bun.Glob('*.parquet').scanSync({ cwd: dir })].filter(file => file !== `${MEXICAN_STREETS_MAPPING.name}.parquet`).sort().map(file => join(dir, file))
    : []
}

async function inputsOf(options: MexicanStreetsOptions): Promise<Record<string, string>> {
  const files = [...addressFiles(options.buildDir).map(file => [file.slice(options.buildDir.length + 1), file] as const), ['directory', options.directory] as const]
  return Object.fromEntries(await Promise.all(files.map(async ([name, file]) => [name, await sha256File(file)] as const)))
}

/** The streets already found from these very inputs, or null. */
export async function currentMexicanStreets(options: MexicanStreetsOptions): Promise<MexicanStreetsReport | null> {
  const file = reportFile(options.buildDir)
  if (!existsSync(file) || !existsSync(mexicanStreetsFile(options.buildDir)))
    return null
  const report = await Bun.file(file).json() as MexicanStreetsReport
  return report.mexicanStreetsVersion === MEXICAN_STREETS_VERSION && report.version === options.version && JSON.stringify(report.inputs) === JSON.stringify(await inputsOf(options))
    ? report
    : null
}

/** Writes `streets.parquet` from the directory and the staged address rows. */
export async function findMexicanStreets(options: MexicanStreetsOptions): Promise<MexicanStreetsReport> {
  const started = performance.now()
  const { buildDir, directory, version } = options
  const files = addressFiles(buildDir)
  if (!files.length)
    throw new Error(`No staged Mexican addresses in ${stageDir(buildDir, 'MX')}: stage them first`)
  mkdirSync(streetsDir(buildDir), { recursive: true })
  const addresses = `read_parquet([${files.map(quoteSql).join(', ')}])`
  const out = mexicanStreetsFile(buildDir)
  const tmp = `${out}.tmp`
  const names = join(streetsDir(buildDir), 'names.tmp.ndjson')
  try {
    // The fold is Bun's, never a SQL imitation of it.
    const writer = freshWriter(names)
    for await (const { street } of duckdbRows<{ street: string }>(`SELECT DISTINCT street FROM (SELECT street FROM ${addresses} UNION ALL SELECT street FROM read_parquet(${quoteSql(directory)}) WHERE reading = 0) WHERE trim(street) <> ''`))
      writer.write(`${JSON.stringify({ street, words: mexicanStreetWords(street), own: namesMexicanStreet(street), shown: mexicanStreetShown(street) })}\n`)
    await writer.end()
    await duckdbExec(mexicanStreetsSql({ addresses, directory, names, out: tmp, version }))
    const counts = await Bun.file(`${tmp}.counts.json`).json() as Record<'houses' | 'unknown' | 'written_otherwise' | 'placeless' | 'streets' | 'gained', number>
    renameSync(tmp, out)
    const report: MexicanStreetsReport = {
      mexicanStreetsVersion: MEXICAN_STREETS_VERSION,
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
    await Bun.write(reportFile(buildDir), `${JSON.stringify(report, null, 2)}\n`)
    return report
  }
  finally {
    for (const file of [names, tmp, `${tmp}.counts.json`]) rmSync(file, { force: true })
  }
}

/** Stages the streets as street-only rows, replacing an earlier run's when they changed. */
export async function stageMexicanStreets(options: { buildDir: string, version: string, changed: boolean, blockedSlugs: readonly string[], knownSlugs?: ReadonlySet<string> }): Promise<StageReport> {
  const { buildDir, version } = options
  if (options.changed) {
    rmSync(stagedFile(buildDir, 'MX', MEXICAN_STREETS_MAPPING.name), { force: true })
    rmSync(stageReportFile(buildDir, 'MX', MEXICAN_STREETS_MAPPING.name), { force: true })
  }
  const { report } = await stageCountry({
    buildDir,
    mapping: MEXICAN_STREETS_MAPPING,
    country: 'MX',
    version,
    input: mexicanStreetsFile(buildDir),
    blockedSlugs: options.blockedSlugs,
    ...(options.knownSlugs ? { knownSlugs: options.knownSlugs } : {}),
  })
  return report
}
