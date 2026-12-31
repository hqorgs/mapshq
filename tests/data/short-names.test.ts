import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { clusterCountry } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec } from '../../app/Data/duckdb'
import { isShortened, kindSpellings, personsName, withKind, withoutYear } from '../../app/Data/ShortNames'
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

  it('joins a Greek saint, king or day written in full and shortened, and shows it in full', () => {
    for (const [one, other, same] of [
      ['ag triados', 'agias triados', true], ['vas georgiou v', 'vasileos georgiou v', true], ['p p germanou', 'palaion patron germanou', true], ['parodos meg alexandrou', 'parodos megalou alexandrou', true],
      // Angeli is no saint, a letter counts the side streets, two kings are two, and a last word is never shortened.
      ['ag arapaki', 'aggeli arapaki', false], ['a parodos plevnas', 'ai parodos plevnas', false], ['vas georgiou a', 'vasileos georgiou v', false], ['ermou', 'ermoupoleos', false], ['ag georg', 'ag georgiou', false],
    ] as const) {
      expect([one, isShortened(one, other, 'GR')]).toEqual([one, same])
      expect([other, isShortened(other, one, 'GR')]).toEqual([other, same])
    }
    const [here, there] = [['GR|18950|11850'], ['GR|18990|11850']]
    expect([...joinSmallWords([
      { name: 'ag triados', addresses: 27, spots: here! }, { name: 'agias triados', addresses: 37, spots: here! },
      // A letter that two of them have beside it says nothing, and neither does a name in another part of the town.
      { name: 'k kotta mylou', addresses: 6, spots: here! }, { name: 'kapetan kotta mylou', addresses: 9, spots: here! }, { name: 'konstantinou kotta mylou', addresses: 9, spots: here! },
      { name: 'ethn antistaseos', addresses: 6, spots: here! }, { name: 'ethnikis antistaseos', addresses: 9, spots: there! },
    ], 'GR')]).toEqual([['ag triados', 'agias triados']])
    expect(fullestSpelling('Βας. Γεωργίου Β', ['Βας. Γεωργίου Β', 'Βασ. Γεωργίου Β', 'Βασιλέως Γεωργίου Β'], 'GR')).toBe('Βασιλέως Γεωργίου Β')
    expect(fullestSpelling('Μαρασλή', ['Γ. Μαρασλή', 'Μαρασλή'], 'GR')).toBe('Μαρασλή')
  })

  it('joins a shortened word of a Spanish, Mexican, Portuguese, Romanian, Hungarian or Bulgarian name with the full one', () => {
    for (const [country, one, other, same] of [
      ['ES', 'calle s joaquim', 'calle sant joaquim', true], ['ES', 'calle josep m jujol', 'calle josep maria jujol', true], ['MX', 'avenida lic benito juarez', 'avenida licenciado benito juarez', true],
      ['PT', 'rua mon airosa', 'rua monsenhor airosa', true], ['RO', 'strada i l caragiale', 'strada ion luca caragiale', true], ['HU', 'jokai m utca', 'jokai mor utca', true], ['BG', 'ulitsa sv naum', 'ulitsa sveti naum', true],
      // Another kind of street, two phases of an estate, a word that begins another, two lettered streets, and a country whose names were not looked at.
      ['ES', 'calle real alta', 'calleja real alta', false], ['ES', 'grupo parqueflores i fase', 'grupo parqueflores ii fase', false], ['ES', 'calle san amand', 'calle sant amand', false],
      ['ES', 'calle a', 'calle antonio', false], ['MX', 'calle 5 a', 'calle 5 antonio', false], ['DE', 'an d muhle', 'an der muhle', false],
    ] as const) {
      expect([country, one, isShortened(one, other, country)]).toEqual([country, one, same])
      expect([country, other, isShortened(other, one, country)]).toEqual([country, other, same])
    }
    const joined = (country: string, area: string, ...names: string[]): Array<[string, string]> =>
      [...joinSmallWords(names.map((name, i) => ({ name, addresses: 9 - i, spots: [`${area}|18950|11850`] })), country)]
    expect(joined('ES', '43300', 'calle sant joaquim', 'calle s joaquim')).toEqual([['calle s joaquim', 'calle sant joaquim']])
    expect(joined('HU', 'HU', 'jokai m utca', 'jokai mor utca')).toEqual([['jokai mor utca', 'jokai m utca']])
    expect(joined('BG', 'BG', 'ulitsa prof boyan nichev', 'ulitsa profesor boyan nichev')).toEqual([['ulitsa profesor boyan nichev', 'ulitsa prof boyan nichev']])
    // Mexico's names are there without their kind too, and `S.` is nobody's where two saints of one name could be meant.
    expect(joined('MX', '45500', 'calle francisco ugarte', 'francisco ugarte')).toEqual([['francisco ugarte', 'calle francisco ugarte']])
    expect(joined('MX', '45500', 'calle san jose norte', 'calle santo jose norte', 'calle s jose norte')).toEqual([])
    expect(fullestSpelling('Calle S. Pere', ['Calle S. Pere', 'Calle Sant Pere'], 'ES')).toBe('Calle Sant Pere')
    expect(fullestSpelling('Rua Mon Airosa', ['Rua Mon Airosa', 'Rua Monsenhor Airosa'], 'PT')).toBe('Rua Monsenhor Airosa')
    expect(fullestSpelling('Strada I. L. Caragiale', ['Strada I. L. Caragiale', 'Strada Ion Luca Caragiale'], 'RO')).toBe('Strada Ion Luca Caragiale')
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
