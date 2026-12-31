import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { clusterCountry } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec } from '../../app/Data/duckdb'
import { kindSpellings, personsName, withKind, withoutYear } from '../../app/Data/ShortNames'
import { fullestSpelling, joinSmallWords } from '../../app/Data/SmallWords'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'

setDefaultTimeout(60_000)

const lit = (v: string): string => `'${v.replaceAll('\'', '\'\'')}'`

describe('one street with more of its name and with less (#482)', () => {
  let root: string
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-short-names-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('reads the first name in a Greek street, before the family name and behind it', () => {
    expect(['georgiou marasli', 'g marasli', 'marasli g', 'marasli', 'an zinni', 'n plastira'].map(personsName)).toEqual([
      { family: 'marasli', first: 'georgiou' }, { family: 'marasli', first: 'g' }, { family: 'marasli', first: 'g' }, { family: 'marasli', first: '' },
      { family: 'zinni', first: 'an' }, { family: 'plastira', first: 'n' },
    ])
    // A saint, a side street, a square, a king, New Smyrna, a second street of a name, and longer names.
    for (const name of ['ag konstantinou', 'par marasli', 'parodos marasli', 'pl dimokratias', 'v georgiou', 'n smyrnis', 'ionias v', 'palaion patron germanou', 'ermou 3'])
      expect(personsName(name)).toBeUndefined()
  })

  it('joins a Greek name with its first name, its letters and neither, and keeps two people apart', () => {
    const [here, there] = [['GR|18950|11850'], ['GR|18990|11850']]
    expect([...joinSmallWords([
      { name: 'marasli', addresses: 40, spots: here! }, { name: 'g marasli', addresses: 7, spots: here! }, { name: 'georgiou marasli', addresses: 2, spots: here! },
      // Two people of one name beside each other: nobody knows whose the bare one is.
      { name: 'papandreou', addresses: 9, spots: here! }, { name: 'g papandreou', addresses: 5, spots: here! }, { name: 'andrea papandreou', addresses: 5, spots: here! },
      // In another part of the town.
      { name: 'averof', addresses: 9, spots: here! }, { name: 'g averof', addresses: 5, spots: there! },
      { name: 'parodos marasli', addresses: 3, spots: here! },
    ], 'GR')].sort()).toEqual([['g marasli', 'marasli'], ['georgiou marasli', 'marasli']])
  })

  it('knows the names a street may have with its kind, and the one it is shown by', () => {
    expect(withKind('marti boneo', 'ES')).toEqual(['calle marti boneo', 'avenida marti boneo', 'plaza marti boneo', 'paseo marti boneo'])
    expect(withKind('senda torrecillas', 'ES')).toEqual(['calle senda torrecillas'])
    expect([withKind('can simo', 'ES'), withKind('calle mayor', 'ES'), withKind('marti boneo', 'PT')]).toEqual([[], [], []])
    expect([kindSpellings('calle avenida tio pepe', 'ES'), kindSpellings('calle mayor', 'ES'), kindSpellings('strada drumul taberei', 'RO')]).toEqual([['avenida tio pepe'], [], ['drumul taberei']])
    expect(fullestSpelling('Martí Boneo', ['Calle Martí Boneo', 'Martí Boneo'], 'ES')).toBe('Calle Martí Boneo')
    expect(fullestSpelling('Calle Avenida Tío Pepe', ['Avenida Tío Pepe', 'Calle Avenida Tío Pepe'], 'ES')).toBe('Avenida Tío Pepe')
    expect(fullestSpelling('Camino Acebos (Somió)', ['Camino Acebos', 'Camino Acebos (Somió)'], 'ES')).toBe('Camino Acebos')
    expect(fullestSpelling('Eroilor', ['Bulevardul Eroilor', 'Eroilor'], 'RO')).toBe('Bulevardul Eroilor')
    expect(fullestSpelling('Calle Mayor', ['Calle Mayor'], 'ES')).toBe('Calle Mayor')
  })

  it('joins a street without its kind to the only one beside it that has one', () => {
    const spots = ['07011|19787|1320']
    expect([...joinSmallWords([
      { name: 'marti boneo', addresses: 60, spots }, { name: 'calle marti boneo', addresses: 4, spots },
      { name: 'espana', addresses: 5, spots }, { name: 'plaza espana', addresses: 9, spots }, { name: 'calle espana', addresses: 8, spots },
      { name: 'can simo', addresses: 5, spots }, { name: 'calle can simo', addresses: 9, spots },
    ], 'ES')]).toEqual([['calle marti boneo', 'marti boneo']])
  })

  it('joins a day with its year and without', () => {
    expect(['rue du 8 mai 1945', 'strada 1 decembrie 1918', 'avenida 25 de abril de 1974', 'rue de la paix', 'route 8 mai', 'calle fase 1980'].map(withoutYear))
      .toEqual(['rue du 8 mai', 'strada 1 decembrie', 'avenida 25 de abril', undefined, undefined, undefined])
    expect([...joinSmallWords([{ name: 'rue du 8 mai', addresses: 47, spots: ['80110|1|1'] }, { name: 'rue du 8 mai 1945', addresses: 40, spots: ['80110|1|1'] }], 'FR')])
      .toEqual([['rue du 8 mai 1945', 'rue du 8 mai']])
  })

  it('knows a village behind an Italian or Spanish street from a part of it', () => {
    const streets = ['bruselas', 'andalucia', 'berlin', 'francfort', 'amberes'].map(name => `calle ${name}`)
    const at = (i: number): string[] => [`29604|${18250 + 10 * i}|-2400`]
    for (const [word, joined] of [['costabella', 5], ['transversal', 0], ['baja', 0]] as const)
      expect(joinSmallWords(streets.flatMap((name, i) => [{ name, addresses: 9, spots: at(i) }, { name: `${name} ${word}`, addresses: 5, spots: at(i) }]), 'ES').size).toBe(joined)
    const farms = [1, 2, 3, 4, 5].map(i => `contrada bucaletto ${'x'.repeat(i)}ab`)
    expect(joinSmallWords(farms.flatMap((name, i) => [{ name, addresses: 9, spots: at(i) }, { name: `${name} uno`, addresses: 5, spots: at(i) }]), 'IT').size).toBe(0)
  })

  it('has every house of them once, shown by the better name and found by both', async () => {
    const towns: Array<[country: string, town: string, postcode: string, rows: Array<[string, string, number]>, shown: string, n: number, other: RegExp]> = [
      ['GR', 'Κορυδαλλός', '181 20', [['Αβέρωφ', '1', 37.9801], ['Αβέρωφ', '3', 37.9803], ['Αβέρωφ', '5', 37.9805], ['Γ. Αβέρωφ', '3', 37.9803], ['Γ. Αβέρωφ', '7', 37.9807]], 'Αβέρωφ', 4, /^g averof$/],
      ['ES', 'Palma', '07011', [['Martí Boneo', '1', 39.5801], ['Martí Boneo', '3', 39.5803], ['Martí Boneo', '5', 39.5805], ['Calle Martí Boneo', '3', 39.5803], ['Calle Martí Boneo', '7', 39.5807]], 'Calle Martí Boneo', 4, /^marti boneo$/],
    ]
    for (const [country, town, postcode, rows, shown, n, other] of towns) {
      const dir = join(root, country)
      const stage = join(dir, 'stage', `country=${country}`)
      mkdirSync(stage, { recursive: true })
      const values = rows.map(([street, number, lat], i) =>
        `('reg', 'a${i}', '${country}', NULL::VARCHAR, NULL::VARCHAR, ${lit(town)}, NULL::VARCHAR, ${lit(postcode)}, ${lit(street)}, ${lit(number)}, NULL::VARCHAR, ${lat}::DOUBLE, 2.6501::DOUBLE, 'rooftop', false, NULL::VARCHAR)`).join(', ')
      await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'reg.parquet')}' (FORMAT parquet)`)
      const { report: conflated } = await conflateCountry({ buildDir: dir, country, sources: sourceTable([{ slug: 'reg', provider: 'national' }]) })
      expect(conflated).toMatchObject({ rowsIn: 5, addresses: 4, streets: 1 })
      const { report } = await clusterCountry({ buildDir: dir, country })
      const docs = new TextDecoder().decode(zstdDecompressSync(readFileSync(report.docsFile))).trim().split('\n').map(line => JSON.parse(line) as { d_street: string, n_addr: number, name: string, name_alt?: string[] })
      expect(docs.map(doc => [doc.d_street, doc.n_addr])).toEqual([[shown, n]])
      expect([docs[0]!.name, ...docs[0]!.name_alt ?? []]).toEqual(expect.arrayContaining([expect.stringMatching(other)]))
    }
  })
})
