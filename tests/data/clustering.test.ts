import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { clusterCells, clusterCountry, clusterReportFile, CLUSTERING_VERSION, emitShards, shardOf, SHARDS, tier2InputFile } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { streetDocumentProblems } from '../../app/Data/StreetDocument'
import { streetId } from '../../app/Data/StreetKey'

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

async function prepare(dir: string): Promise<void> {
  const stage = join(dir, 'stage', 'country=FR')
  mkdirSync(stage, { recursive: true })
  const values = ROWS.map(([id, loc, pc, street, num, lat, lon]) =>
    `('reg-fr', ${lit(id)}, 'FR', NULL::VARCHAR, NULL::VARCHAR, ${lit(loc)}, NULL::VARCHAR, ${lit(pc)}, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'unknown', false)`).join(', ')
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
  await conflateCountry({ buildDir: dir, country: 'FR', sources: sourceTable([{ slug: 'reg-fr', provider: 'national' }]) })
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

  it('puts every launch country in exactly one of four to six shards', () => {
    const all = Object.values(SHARDS).flat()
    expect(new Set(all).size).toBe(all.length)
    expect(Object.keys(SHARDS).length).toBeGreaterThanOrEqual(4)
    expect(Object.keys(SHARDS).length).toBeLessThanOrEqual(6)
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

  it('keys the Tier 2 input by the document ids', async () => {
    const rows = await Array.fromAsync(duckdbRows<{ ids: number, rows: number }>(`SELECT count(DISTINCT street_id) AS ids, count(*) AS rows FROM '${tier2InputFile(join(root, 'a'), 'FR')}'`))
    expect(Number(rows[0]!.ids)).toBe(4)
    expect(Number(rows[0]!.rows)).toBe(9) // numbered points only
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
