import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { HELD_OUT } from '../../app/Data/bench/recall'
import { clusterCountry } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { findOtherNames, otherNamesFile, otherNamesOf, sharesTellingWord } from '../../app/Data/OtherNames'
import { sourceTable } from '../../app/Data/SourcePriority'
import { stageDir } from '../../app/Data/Staging'
import { STAGING_COLUMNS } from '../../app/Data/StagingSchema'
import { profileFor } from '../../app/Search/profiles'

/**
 * The other names people write for a street (#391): a register of a small
 * town, and businesses at its houses that write the streets otherwise.
 */

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const [LAT, LON] = [45.81, 15.97]
/** About a metre north. */
const M = 1 / 111_320
const RELEASE = '2026-12-16.0'

type House = [street: string, number: string, metres: number]

function readDocs(file: string): StreetImportDocument[] {
  const text = new TextDecoder().decode(zstdDecompressSync(readFileSync(file)))
  return text.trim().split('\n').map(l => JSON.parse(l) as StreetImportDocument)
}

describe('the other names of a street (#391)', () => {
  let root = ''
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-other-names-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const quoted = (value: string): string => `'${value.replaceAll('\'', '\'\'')}'`
  /** Ids the build reads; the accuracy run keeps the others (`HELD_OUT`). */
  const read = (i: number): string => {
    for (let n = 0; ; n++) {
      const id = `b${i}-${n}`
      if (new Bun.CryptoHasher('md5').update(id).digest('hex') >= '08')
        return id
    }
  }

  async function build(name: string, register: House[], businesses: House[], country = 'HR'): Promise<{ buildDir: string, country: string, overtureRelease: string, places: string }> {
    const buildDir = join(root, name)
    // A business outside its country is not read.
    const at = country === 'SK' ? { lat: 48.74, lon: 19.15 } : { lat: LAT, lon: LON }
    mkdirSync(stageDir(buildDir, country), { recursive: true })
    const row = ([street, number, metres]: House, i: number): string => {
      const values: Record<string, string> = { source_slug: `'overture-${country.toLowerCase()}'`, source_id: `'r${i}'`, country: `'${country}'`, locality: `'Zagreb'`, postcode: `'10000'`, street: quoted(street), number: quoted(number), lat: String(at.lat + metres * M), lon: String(at.lon), placement: `'rooftop'`, retired: 'false' }
      return `SELECT ${Object.entries(STAGING_COLUMNS).map(([column, type]) => `CAST(${values[column] ?? 'NULL'} AS ${type}) AS ${column}`).join(', ')}`
    }
    await duckdbExec(`COPY (${register.map(row).join(' UNION ALL ')}) TO '${join(stageDir(buildDir, country), 'overture-addresses.parquet')}' (FORMAT parquet)`)
    const places = join(root, `${name}-places.parquet`)
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${businesses.map(([street, number, metres], i) => `('${read(i)}', {'primary': 'Secret Name'}, [{'freeform': ${quoted(`${street} ${number}`)}, 'country': '${country}', 'postcode': ''}], [{'dataset': 'meta'}], {'xmin': ${at.lon}::DOUBLE, 'xmax': ${at.lon}::DOUBLE, 'ymin': ${at.lat + metres * M}::DOUBLE, 'ymax': ${at.lat + metres * M}::DOUBLE})`).join(', ')}) t(id, names, addresses, sources, bbox)) TO '${places}' (FORMAT parquet)`)
    await conflateCountry({ buildDir, country, sources: sourceTable([{ slug: `overture-${country.toLowerCase()}`, provider: 'overture' }]) })
    return { buildDir, country, overtureRelease: RELEASE, places }
  }

  it('tells by the words whether two names can be one street\'s', () => {
    expect(sharesTellingWord(['busiceva'], ['brune', 'busica'])).toBe(true)
    expect(sharesTellingWord(['barreiros'], ['moinhos'])).toBe(false)
    expect(sharesTellingWord(['4', 'novembre'], ['27', 'novembre'])).toBe(false)
    expect(sharesTellingWord(['ih', '10', 'w'], ['10'])).toBe(true)
    expect(sharesTellingWord(['95'], ['old', 'dixie'])).toBe(false)
  })

  it('takes two houses only from names alike, and none from a street that collects names', () => {
    const profile = profileFor('DE')!
    const name = (written: string, of: string, numbers: number, of_numbers = numbers, own = 0): Parameters<typeof otherNamesOf>[0][number] => ({ written, key: written.toLowerCase(), of, numbers, of_numbers, own, locality: 'Ort' })
    expect(otherNamesOf([name('Kirchgasse', 'untere gasse', 3), name('Mainzer Weg', 'untere gasse', 2), name('Untergasse', 'untere gasse', 2), name('Marktgasse', 'untere gasse', 3, 9)], profile).names).toEqual(['Kirchgasse', 'Untergasse'])
    expect(otherNamesOf([name('Radčická ev. č.', 'radcicka', 3), name('Radčická č.p.', 'radcicka', 3), name('Radčická cesta', 'radcicka', 3)], profileFor('CZ')!).names).toEqual(['Radčická cesta'])
    const many = ['Kirchgasse', 'Mainzer', 'Eichenweg', 'Harzweg', 'Deichweg'].map(street => name(street, 'gross umstadter', 4))
    expect(otherNamesOf(many, profile)).toEqual({ names: [], unrelated: 5 })
    // Most of its businesses write its own name: a long street, not a wrong one.
    expect(otherNamesOf(many.map(street => ({ ...street, own: 40 })), profile).names).toHaveLength(5)
    expect(otherNamesOf([name('Ort', 'untere gasse', 9)], profile).names).toEqual([])
  })

  it('finds a street by the name its businesses write, and shows its own', async () => {
    const options = await build('zagreb', [
      ['Gajeva ulica', '21', 0], ['Gajeva ulica', '23', 60], ['Gajeva ulica', '40', 120], ['Gajeva ulica', '42', 180],
      ['Ilica', '1', 2000], ['Ilica', '3', 2060], ['Ilica', '5', 2120], ['Vlaška ulica', '7', 4000], ['Vlaška ulica', '9', 4060], ['Vlaška ulica', '11', 4120],
    ], [
      ['Ulica Ljudevita Gaja', '21', 5], ['Ulica Ljudevita Gaja', '23', 65], ['Ulica Ljudevita Gaja', '40', 125],
      // One house proves nothing, nor do two of a name unlike the street's.
      ['Praška ulica', '42', 180], ['Nova cesta', '1', 2000], ['Nova cesta', '3', 2060],
      // The town has an Ilica of its own, though these lie on another street.
      ['Ilica', '7', 4000], ['Ilica', '9', 4060], ['Ilica', '11', 4120],
    ])
    const { report, skipped } = await findOtherNames(options)
    expect(skipped).toBe(false)
    expect(report).toMatchObject({ businesses: 9, streets: 1, names: 1, doubtful: [] })
    const file = otherNamesFile(options.buildDir, 'HR')
    expect(await Array.fromAsync(duckdbRows<{ names: string[] }>(`SELECT names FROM read_parquet('${file}')`))).toEqual([{ names: ['Ulica Ljudevita Gaja'] }])

    const { report: clustered } = await clusterCountry({ buildDir: options.buildDir, country: 'HR', otherNames: { file, sha256: report.sha256, names: report.names } })
    const gajeva = readDocs(clustered.docsFile).find(doc => doc.d_street === 'Gajeva ulica')!
    expect(gajeva.name_alt.some(name => name.includes('ljudevita gaja'))).toBe(true)
    expect(readDocs(clustered.docsFile).map(doc => doc.d_street).sort()).toEqual(['Gajeva ulica', 'Ilica', 'Vlaška ulica'])
    // Found again only when something changed.
    expect((await findOtherNames(options)).skipped).toBe(true)
    expect((await clusterCountry({ buildDir: options.buildDir, country: 'HR', otherNames: { file, sha256: report.sha256, names: report.names } })).skipped).toBe(true)
    expect((await clusterCountry({ buildDir: options.buildDir, country: 'HR' })).skipped).toBe(false)
  })

  it('reads both numbers of a Slovak house', async () => {
    const options = await build('slovak', [['Hlavná', '677/10', 0], ['Hlavná', '678/12', 60], ['Hlavná', '679/14', 120]], [['Ulica Mieru', '10', 0], ['Ulica Mieru', '678', 60], ['Ulica Mieru', '14', 120]], 'SK')
    expect((await findOtherNames(options)).report).toMatchObject({ atHouse: 3, streets: 1, names: 1 })
  })

  it('reads no name of a business, and leaves the held-out ones alone', async () => {
    expect(HELD_OUT).toContain('md5(id)')
    const options = await build('none', [['Gajeva ulica', '21', 0], ['Gajeva ulica', '23', 60]], [['Trg', '1', 9000]])
    expect((await findOtherNames(options)).report).toMatchObject({ streets: 0, names: 0 })
    const file = otherNamesFile(options.buildDir, 'HR')
    expect(await Array.fromAsync(duckdbRows(`SELECT * FROM read_parquet('${file}')`))).toEqual([])
    expect((await Bun.file(file).text()).includes('Secret')).toBe(false)
  })
})
