import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { LocalityPopulations } from '../../app/Data/Populations'
import { capitalsSql, clusterCells, clusterCountry, clusterIds, clusterReportFile, CLUSTERING_VERSION, documentPasses, documentRows, DOCUMENTS_PER_PASS, emitShards, ROWS_PER_PASS, shardOf, SHARDS, tier2InputFile } from '../../app/Data/Clustering'
import { conflatedFile, conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { streetDocumentProblems } from '../../app/Data/StreetDocument'
import { PreviousStreets } from '../../app/Data/PreviousStreets'
import { canonicalStreetKey, streetId, streetIdOfKey } from '../../app/Data/StreetKey'
import { writeRedirects } from '../../app/Search/redirects'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

/** (id, locality, postcode, street, number, lat, lon) */
type Row = [string, string, string, string | null, string | null, number, number]

const ROWS: Row[] = [
  // Rue de l'Église, centre of Plougastel...
  ['a1', 'Plougastel-Daoulas', '29470', 'Rue de l\'Église', '1', 48.3720, -4.3700],
  ['a2', 'Plougastel-Daoulas', '29470', 'Rue de l\'Église', '2', 48.3721, -4.3702],
  ['a3', 'Plougastel-Daoulas', '29470', 'Rue de l\'Église', '4', 48.3722, -4.3704],
  // ...and a second Rue de l'Église in a hamlet of the same commune, 5 km away.
  ['b1', 'Plougastel-Daoulas', '29470', 'Rue de l\'Église', '1', 48.3720, -4.3020],
  ['b2', 'Plougastel-Daoulas', '29470', 'Rue de l\'Église', '3', 48.3721, -4.3022],
  // A long avenue spanning two touching cells stays one document.
  ['c1', 'Brest', '29200', 'Avenue Foch', '10', 48.3900, -4.4860],
  ['c2', 'Brest', '29200', 'Avenue Foch', '80', 48.3990, -4.4860],
  // A village addressed by number only.
  ['v1', 'Lanvéoc', '29160', null, '7', 48.2880, -4.4610],
  ['v2', 'Lanvéoc', '29160', null, '9', 48.2882, -4.4612],
  // A point without a number still counts for the street, not for n_addr.
  ['n1', 'Brest', '29200', 'Avenue Foch', null, 48.3950, -4.4860],
]

const lit = (v: string | null): string => v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`

async function prepare(dir: string, placement = 'unknown', input = ROWS, country = 'FR'): Promise<void> {
  const stage = join(dir, 'stage', `country=${country}`)
  mkdirSync(stage, { recursive: true })
  const values = input.map(([id, loc, pc, street, num, lat, lon]) =>
    `('reg-fr', ${lit(id)}, ${lit(country)}, NULL::VARCHAR, NULL::VARCHAR, ${lit(loc)}, NULL::VARCHAR, ${lit(pc)}, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, ${lit(placement)}, false, NULL::VARCHAR)`).join(', ')
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
  await conflateCountry({ buildDir: dir, country, sources: sourceTable([{ slug: 'reg-fr', provider: 'national' }]) })
}

function readDocs(file: string): StreetImportDocument[] {
  const text = new TextDecoder().decode(zstdDecompressSync(readFileSync(file)))
  return text.trim().split('\n').map(l => JSON.parse(l) as StreetImportDocument)
}

let root: string

describe('street clustering (#34)', () => {
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-cluster-'))
    await prepare(join(root, 'a'))
    await prepare(join(root, 'b'))
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('joins touching cells and separates distant ones', () => {
    expect(clusterCells([{ cx: 0, cy: 0, n: 3 }, { cx: 1, cy: 1, n: 1 }]).length).toBe(1)
    const split = clusterCells([{ cx: 0, cy: 0, n: 1 }, { cx: 3, cy: 0, n: 5 }])
    expect(split.map(c => c[0]!.cx)).toEqual([3, 0]) // largest first
  })

  it('keeps a straight north-south street whole at any longitude (#272)', () => {
    const deg = 1.5 / 111.32
    const at = (lat: number, lon: number): { cx: number, cy: number, n: number } => {
      const cy = Math.floor(lat / deg)
      return { cy, cx: Math.floor(lon * Math.cos((cy + 0.5) * deg * Math.PI / 180) / deg), n: 1 }
    }
    for (const [lat, lon] of [[47.5, -122.3], [39.6, -104.9], [33.9, -118.3], [40.7, -73.9], [40.4, -3.7], [60.2, 24.9], [-33.9, 151.2], [64.1, -21.9]] as const) {
      for (let street = 0; street < 200; street++) {
        const cells = new Map<string, { cx: number, cy: number, n: number }>()
        for (let k = 0; k < 90; k++) {
          const cell = at(lat + k * 0.001, lon + street * 0.0003)
          cells.set(`${cell.cx}:${cell.cy}`, cell)
        }
        expect(clusterCells([...cells.values()])).toHaveLength(1)
      }
    }
    // Two rows up, or two cells aside in the row above, is still apart.
    const { cx, cy } = at(47.5, -122.3)
    const above = Math.floor((cx + 0.5) * Math.cos((cy + 1.5) * deg * Math.PI / 180) / Math.cos((cy + 0.5) * deg * Math.PI / 180))
    expect(clusterCells([{ cx, cy, n: 1 }, { cx: above, cy: cy + 1, n: 1 }])).toHaveLength(1)
    expect(clusterCells([{ cx, cy, n: 1 }, { cx: above + 3, cy: cy + 1, n: 1 }])).toHaveLength(2)
    expect(clusterCells([{ cx, cy, n: 1 }, { cx: above - 3, cy: cy + 1, n: 1 }])).toHaveLength(2)
  })

  it('puts every launch country in exactly one of four to eight shards', () => {
    const all = Object.values(SHARDS).flat()
    expect(new Set(all).size).toBe(all.length)
    expect(Object.keys(SHARDS).length).toBeGreaterThanOrEqual(4)
    expect(Object.keys(SHARDS).length).toBeLessThanOrEqual(8)
    expect(shardOf('FR')).toBe('eu-west')
  })

  it('emits valid documents: split namesakes, one avenue, a findable village', async () => {
    const { report } = await clusterCountry({ buildDir: join(root, 'a'), country: 'FR' })
    const docs = readDocs(report.docsFile)
    for (const d of docs) expect(streetDocumentProblems(d)).toEqual([])
    for (const d of docs) expect(d.source).toBe('reg-fr') // the credit of a street-level result (#44)
    expect(docs.map(d => BigInt(d.id))).toEqual(docs.map(d => BigInt(d.id)).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)))

    const eglise = docs.filter(d => d.d_street === 'Rue de l\'Église')
    expect(eglise.length).toBe(2)
    expect(eglise[0]!.id).not.toBe(eglise[1]!.id)
    expect(eglise[0]!.location).not.toEqual(eglise[1]!.location)
    const base = streetId({ country: 'FR', locality: 'Plougastel-Daoulas', street: 'Rue de l\'Église' }).toString()
    expect(eglise.find(d => d.n_addr === 3)!.id).toBe(base) // the larger cluster keeps the street id

    const foch = docs.filter(d => d.d_street === 'Avenue Foch')
    expect(foch.length).toBe(1)
    expect(foch[0]!.n_addr).toBe(2)
    expect(foch[0]!.locality).toEqual(['brest'])
    expect(foch[0]!.postcodes).toEqual(['29200'])

    const village = docs.find(d => d.d_locality === 'Lanvéoc')!
    expect(village.name).toBe('lanveoc')
    expect(village.n_addr).toBe(2)
    expect(report).toMatchObject({ documents: 4, splitStreets: 1, villageDocuments: 1, addresses: 9 })
    for (const d of docs) expect(Number.isInteger(d.importance)).toBe(true)
  })

  it('recases names in capitals where the place writes them that way, and only there (#236)', async () => {
    const dir = join(root, 'capitals')
    const at = (i: number): [number, number] => [38.78 + i * 0.001, -90.48]
    const rows: Row[] = [
      ...['MAIN Street', 'South OAK Street', 'JEFFERSON Street', 'CLAY Street', 'County Road 200', 'US HIGHWAY 94'].map((street, i): Row => [`s${i}`, 'Saint Charles', '63301', street, '10', ...at(i)]),
      ...['JFK Drive', 'NASA Parkway', 'MARSHALL Drive', 'Main Street', 'Maple Avenue', 'Willow Lane', 'Church ST'].map((street, i): Row => [`h${i}`, 'Houston', '77058', street, '10', ...at(20 + i)]),
    ]
    await prepare(dir, 'unknown', rows, 'US')
    const { report } = await clusterCountry({ buildDir: dir, country: 'US' })
    const streets = (city: string): string[] => readDocs(report.docsFile).filter(d => d.d_locality === city).map(d => d.d_street).sort()
    expect(streets('Saint Charles')).toEqual(['Clay Street', 'County Road 200', 'Jefferson Street', 'Main Street', 'South Oak Street', 'US Highway 94'])
    expect(streets('Houston')).toEqual(['Church St', 'JFK Drive', 'Main Street', 'Maple Avenue', 'Marshall Drive', 'NASA Parkway', 'Willow Lane'])
  })

  it('makes street-only documents from a street source: no addresses, the other-language name searchable (#26)', async () => {
    const dir = join(root, 'gb')
    const stage = join(dir, 'stage', 'country=GB')
    mkdirSync(stage, { recursive: true })
    // OS Open Names rows: two stretches of one Cardiff road with its Welsh name, and a Westminster road.
    const values = [
      `('os-open-names-gb', 's1', 'GB', 'Wales', 'Cardiff', 'Caerdydd / Cardiff', NULL::VARCHAR, 'CF10', 'QUEEN STREET', NULL::VARCHAR, NULL::VARCHAR, 51.4816::DOUBLE, -3.1760::DOUBLE, 'unknown', false, 'Heol y Frenhines')`,
      `('os-open-names-gb', 's2', 'GB', 'Wales', 'Cardiff', 'Caerdydd / Cardiff', NULL::VARCHAR, 'CF10', 'Queen Street', NULL::VARCHAR, NULL::VARCHAR, 51.4820::DOUBLE, -3.1720::DOUBLE, 'unknown', false, 'Heol y Frenhines')`,
      `('os-open-names-gb', 's3', 'GB', 'London', 'City of Westminster', 'City of Westminster', 'London', 'SW1A', 'Whitehall', NULL::VARCHAR, NULL::VARCHAR, 51.5045::DOUBLE, -0.1265::DOUBLE, 'unknown', false, NULL::VARCHAR)`,
    ].join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    await conflateCountry({ buildDir: dir, country: 'GB', sources: sourceTable([{ slug: 'os-open-names-gb', provider: 'national' }]) })
    const { report } = await clusterCountry({ buildDir: dir, country: 'GB' })
    const docs = readDocs(report.docsFile)
    for (const d of docs) expect(streetDocumentProblems(d)).toEqual([])
    expect(report).toMatchObject({ documents: 2, addresses: 0 })
    const queen = docs.find(d => d.d_street === 'Queen Street')!
    expect(queen).toMatchObject({ d_locality: 'Caerdydd / Cardiff', n_addr: 0, postcodes: ['cf10'], d_postcode: 'CF10', source: 'os-open-names-gb' })
    expect(queen.name_alt.some(a => a.includes('frenhines'))).toBe(true)
    // A bilingual locality is each of its names too.
    expect(queen.locality).toEqual(expect.arrayContaining(['caerdydd cardiff', 'caerdydd', 'cardiff']))
    // London is the post's town; the borough still finds the street (#412).
    const whitehall = docs.find(d => d.d_street === 'Whitehall')!
    expect(whitehall).toMatchObject({ d_locality: 'London', postcodes: ['sw1a'] })
    expect(whitehall.locality).toEqual(expect.arrayContaining(['london', 'city of westminster']))
    const [t2] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM '${tier2InputFile(dir, 'GB')}'`))
    expect(Number(t2!.n)).toBe(0) // nothing for Tier 2

    // A road covers what its register says it reaches (#409); one without an extent, its points.
    const file = join(dir, 'extents.parquet')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ('s1', 51.4800, -3.1790, 51.4822, -3.1750), ('s3', NULL, NULL, NULL, NULL)) t(id, south, west, north, east)) TO '${file}' (FORMAT parquet)`)
    const wide = readDocs((await clusterCountry({ buildDir: dir, country: 'GB', extents: { file, sha256: 'a' } })).report.docsFile)
    expect(wide.map(d => d.id)).toEqual(docs.map(d => d.id))
    expect(queen.bbox).toEqual([-3.176, 51.4816, -3.172, 51.482])
    expect(wide.find(d => d.d_street === 'Queen Street')!.bbox).toEqual([-3.179, 51.48, -3.172, 51.4822])
    expect(wide.find(d => d.d_street === 'Whitehall')!.bbox).toEqual(docs.find(d => d.d_street === 'Whitehall')!.bbox)
  })

  it('aggregates documents in ascending id ranges that cover every id, with the same rows as one pass', async () => {
    expect(documentPasses(10, 10)).toEqual([{ from: 0n, to: null }])
    const passes = documentPasses(DOCUMENTS_PER_PASS * 3, 0)
    expect(passes.length).toBe(3)
    expect(passes[0]!.from).toBe(0n)
    expect(passes[2]!.to).toBeNull()
    for (let i = 1; i < passes.length; i++) expect(passes[i]!.from).toBe(passes[i - 1]!.to!)
    expect(documentPasses(1, ROWS_PER_PASS * 2 + 1).length).toBe(3) // rows count too

    const dir = join(root, 'a')
    const cellmap = join(root, 'passes-cellmap.ndjson')
    await Bun.write(cellmap, `${JSON.stringify({ id: '0', cx: 0, cy: 0, doc: '0' })}\n`)
    const conflated = conflatedFile(dir, 'FR')
    const capitals = join(root, 'passes-capitals.parquet')
    await duckdbExec(capitalsSql(conflated, [], capitals))
    const one = await Array.fromAsync(documentRows(conflated, cellmap, undefined, capitals, 1, 1))
    const many = await Array.fromAsync(documentRows(conflated, cellmap, undefined, capitals, DOCUMENTS_PER_PASS * 16, 0))
    expect(one.length).toBeGreaterThan(1)
    expect(many).toEqual(one)
  })

  it('keys the Tier 2 input by the document ids', async () => {
    const rows = await Array.fromAsync(duckdbRows<{ ids: number, rows: number }>(`SELECT count(DISTINCT street_id) AS ids, count(*) AS rows FROM '${tier2InputFile(join(root, 'a'), 'FR')}'`))
    expect(Number(rows[0]!.ids)).toBe(4)
    expect(Number(rows[0]!.rows)).toBe(9) // numbered points only
  })

  it('stores a staged range point, which has no span, as an approximate parcel placement', async () => {
    // NAD's Linear Geocode: one number placed along the street. Tier 2 keeps
    // `range` for entries with a span and rejects a spanless one.
    const dir = join(root, 'range')
    await prepare(dir, 'range')
    await clusterCountry({ buildDir: dir, country: 'FR' })
    const rows = await Array.fromAsync(duckdbRows<{ placement: string, n: number }>(`SELECT placement, count(*) AS n FROM '${tier2InputFile(dir, 'FR')}' GROUP BY 1`))
    expect(rows.map(r => [r.placement, Number(r.n)])).toEqual([['parcel', 9]])
  })

  it('gives unchanged shards an identical content hash across runs', async () => {
    await clusterCountry({ buildDir: join(root, 'b'), country: 'FR' })
    const [a] = await emitShards(join(root, 'a'), ['FR'])
    const [b] = await emitShards(join(root, 'b'), ['FR'])
    expect(a!.shard).toBe('eu-west')
    expect(readFileSync(a!.file).toString("base64")).toBe(readFileSync(b!.file).toString("base64"))
    expect(readDocs(a!.file)).toEqual(readDocs(b!.file))
    expect(a!.contentHash).toBe(b!.contentHash)
    expect(a!.sha256).toBe(b!.sha256)
    expect(readDocs(a!.file).length).toBe(4)
  })

  it('clusters again when the locality populations change, and only then (#36)', async () => {
    const populations = new LocalityPopulations('FR', [{ id: 1, name: 'Paris', ascii: 'Paris', alternates: [], lat: 48.85, lng: 2.35, feature: 'PPLC', country: 'FR', population: 2_138_551 } as unknown as GeoNamesPlace])
    const first = await clusterCountry({ buildDir: join(root, 'a'), country: 'FR', populations })
    expect(first.skipped).toBe(false)
    expect(first.report.populationsSha256).toBe(populations.sha256)
    expect((await clusterCountry({ buildDir: join(root, 'a'), country: 'FR', populations })).skipped).toBe(true)
    expect((await clusterCountry({ buildDir: join(root, 'a'), country: 'FR' })).skipped).toBe(false)
  })

  it('skips a country it already clustered, and rebuilds one clustered by an older version', async () => {
    const dir = join(root, 'a')
    expect((await clusterCountry({ buildDir: dir, country: 'FR' })).skipped).toBe(true)
    const file = clusterReportFile(dir, 'FR')
    const report = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify({ ...report, clusteringVersion: CLUSTERING_VERSION - 1 }))
    const again = await clusterCountry({ buildDir: dir, country: 'FR' })
    expect(again.skipped).toBe(false)
    expect(again.report.clusteringVersion).toBe(CLUSTERING_VERSION)
  })
})

describe('a street keeps the id the previous release gave it (#263)', () => {
  const CELL = 1.5 / 111.32
  const KEY = 'FR||plougastel daoulas|rue de l eglise'
  /** A cluster of one cell on the equator, `n` points strong. */
  const at = (cx: number, n: number) => [{ cx, cy: 0, n }]
  const over = (cx: number, to = cx): [number, number, number, number] => [(cx + 0.4) * CELL, 0.4 * CELL, (to + 0.6) * CELL, 0.6 * CELL]
  const release = (streets: Record<string, [number, number, number, number]>, retired: string[] = []) => {
    const ids = new Map(Object.entries(streets).map(([key, extent]) => [streetIdOfKey(key), extent]))
    const gone = new Set(retired.map(streetIdOfKey))
    return { release: 'before', extent: (id: bigint) => ids.get(id), retired: (id: bigint) => gone.has(id) }
  }

  it('gives a first release the ids it always had', () => {
    expect(clusterIds(KEY, [at(9, 50), at(0, 10)])).toEqual([KEY, `${KEY}#0:0`])
  })

  it('leaves both in place when the smaller one becomes the larger', () => {
    const before = release({ [KEY]: over(0), [`${KEY}#9:0`]: over(9) })
    expect(clusterIds(KEY, [at(0, 50), at(9, 10)], before)).toEqual([KEY, `${KEY}#9:0`])
    expect(clusterIds(KEY, [at(9, 90), at(0, 50)], before)).toEqual([`${KEY}#9:0`, KEY])
  })

  it('does not let a new and larger street take the id of the one that was there', () => {
    expect(clusterIds(KEY, [at(9, 90), at(0, 50)], release({ [KEY]: over(0) }))).toEqual([`${KEY}#9:0`, KEY])
  })

  it('does not hand the id of a street that left the data to the one that is left', () => {
    expect(clusterIds(KEY, [at(9, 10)], release({ [KEY]: over(0), [`${KEY}#9:0`]: over(9) }))).toEqual([`${KEY}#9:0`])
    // Nor in the release after that, when the id is only in the redirect table.
    expect(clusterIds(KEY, [at(20, 30), at(9, 10)], release({ [`${KEY}#9:0`]: over(9) }, [KEY]))).toEqual([`${KEY}#20:0`, `${KEY}#9:0`])
  })

  it('keeps an id made from a cell that is no longer the lowest', () => {
    const grown = [{ cx: 8, cy: 0, n: 4 }, { cx: 9, cy: 0, n: 10 }]
    expect(clusterIds(KEY, [at(0, 50), grown], release({ [KEY]: over(0), [`${KEY}#9:0`]: over(9) }))).toEqual([KEY, `${KEY}#9:0`])
  })

  it('keeps the street id when two streets grow into one', () => {
    const one = [0, 1, 2, 3].map(cx => ({ cx, cy: 0, n: cx < 3 ? 20 : 5 }))
    expect(clusterIds(KEY, [one], release({ [KEY]: over(0, 1), [`${KEY}#3:0`]: over(3) }))).toEqual([KEY])
    expect(clusterIds(KEY, [[...one, ...at(4, 1)], at(9, 3)], release({ [KEY]: over(0, 1), [`${KEY}#3:0`]: over(3) }))).toEqual([KEY, `${KEY}#9:0`])
  })

  it('never gives one id to two streets', () => {
    const before = release({ [KEY]: over(0, 30), [`${KEY}#9:0`]: over(9), [`${KEY}#20:0`]: over(20) })
    for (const clusters of [[at(9, 9), at(20, 8), at(0, 7), at(14, 6)], [at(20, 9), at(9, 1)], [at(40, 9), at(9, 1)]]) {
      const ids = clusterIds(KEY, clusters, before)
      expect(new Set(ids).size).toBe(clusters.length)
    }
  })

  it('reads the ids from a release and builds the next one with them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-previous-'))
    try {
      await prepare(join(dir, 'one'))
      const one = (await clusterCountry({ buildDir: join(dir, 'one'), country: 'FR' })).report
      expect(one.previousRelease).toBeNull()
      const release = join(dir, 'release')
      mkdirSync(release)
      writeFileSync(join(release, 'streets-eu-west.jsonl.zst'), readFileSync(one.docsFile))
      writeRedirects(release, new Map([['77', { successor: null, since: '2026-12-01' }]]), { release: 'one', previous: 'none' })

      const eglise = (file: string) => readDocs(file).filter(d => d.d_street === 'Rue de l\'Église')
      const base = streetIdOfKey(canonicalStreetKey({ country: 'FR', locality: 'Plougastel-Daoulas', street: 'Rue de l\'Église' })).toString()
      const hamlet = eglise(one.docsFile).find(d => d.id !== base)!

      // The hamlet's street, the smaller one, gets four more houses and becomes the larger.
      const more: Row[] = [5, 7, 9, 11].map(n => [`b${n}`, 'Plougastel-Daoulas', '29470', 'Rue de l\'Église', String(n), 48.3721, -4.3022])
      await prepare(join(dir, 'two'), 'unknown', [...ROWS, ...more])
      const moved = (await clusterCountry({ buildDir: join(dir, 'two'), country: 'FR' })).report
      expect(eglise(moved.docsFile).find(d => d.n_addr === 6)!.id).toBe(base) // what #263 is about

      const previous = await PreviousStreets.read('one', release, 'eu-west', 'FR')
      expect(previous.size).toBe(one.documents)
      expect([previous.retired(77n), previous.retired(78n)]).toEqual([true, false])
      const { report, skipped } = await clusterCountry({ buildDir: join(dir, 'two'), country: 'FR', previous })
      previous.close()
      expect(skipped).toBe(false)
      expect(report).toMatchObject({ previousRelease: 'one', keptIds: 2 })
      const now = eglise(report.docsFile)
      expect(now.find(d => d.n_addr === 6)!.id).toBe(hamlet.id)
      expect(now.find(d => d.n_addr === 3)!.id).toBe(base)

      // The address store's rows follow: each house is under the id of its own street.
      const rows = await Array.fromAsync(duckdbRows<{ id: string, n: number }>(`SELECT CAST(street_id AS VARCHAR) AS id, count(*) AS n FROM read_parquet('${report.tier2File}') WHERE street_id IN (${base}, ${hamlet.id}) GROUP BY 1`))
      expect(Object.fromEntries(rows.map(r => [r.id, Number(r.n)]))).toEqual({ [base]: 3, [hamlet.id]: 6 })

      // A country the previous release did not cover.
      expect((await PreviousStreets.read('one', release, 'eu-south', 'IT')).size).toBe(0)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
