import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import type { DocumentRow } from '../../app/Data/Clustering'
import { clusterCountry, toDocument } from '../../app/Data/Clustering'
import { conflateCountry, conflatedFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { fullestSpelling, joinSmallWords, spotSql, withoutHouseName, withoutSmallWords, writesVillages } from '../../app/Data/SmallWords'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { placesNear } from '../../app/Data/TownSpellings'
import { computeRedirects } from '../../app/Search/redirects'
import type { StreetDocument } from '../../app/Search/StreetIndex'

setDefaultTimeout(60_000)

const lit = (v: string): string => `'${v.replaceAll('\'', '\'\'')}'`

describe('one street with and without its small words (#418)', () => {
  let root: string
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-small-words-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('leaves out the words between the kind of street and the end of its name', () => {
    expect(withoutSmallWords('rua das amoreiras', 'PT')).toBe('rua amoreiras')
    expect(withoutSmallWords('calle puente de la morena', 'ES')).toBe('calle puente morena')
    expect(withoutSmallWords('calle l esquirol', 'ES')).toBe('calle esquirol')
    expect(withoutSmallWords('carretera d esclanya', 'ES')).toBe('carretera esclanya')
    expect(withoutSmallWords('avinguda de la diagonal', 'ES')).toBe('avenida diagonal')
    expect(withoutSmallWords('rua', 'ES')).toBe('rua')
    expect(withoutSmallWords('rua amoreiras', 'PT')).toBe('rua amoreiras')
  })

  it('keeps a letter that is the name, a cut-off end and the names of other countries', () => {
    for (const name of ['andador d', 'andador e', 'andador l', 'calle d 14'])
      expect(withoutSmallWords(name, 'ES')).toBe(name)
    expect(withoutSmallWords('rua d marcos cruz', 'PT')).toBe('rua d marcos cruz')
    expect(withoutSmallWords('camino pobla de montornes de la', 'ES')).toBe('camino pobla montornes la')
    expect(withoutSmallWords('calle maria ribas i bertran de', 'ES')).toBe('calle maria ribas i bertran')
    expect(withoutSmallWords('calle de', 'ES')).toBe('calle de')
    expect(withoutSmallWords('rue de la paix', 'FR')).toBe('rue de la paix')
    expect(withoutSmallWords('calle de reforma', 'MX')).toBe('calle de reforma')
  })

  it('goes by the spelling with most addresses, where the houses stand together', () => {
    const joined = joinSmallWords([
      // Beside it, in another postcode area.
      { name: 'calle flores', addresses: 1, spots: ['75710|9600|-49001'] },
      { name: 'calle las flores', addresses: 70, spots: ['75720|9600|-49000', '75720|9601|-49000'] },
      { name: 'calle de las flores', addresses: 3, spots: ['75720|9602|-49001', '75730|9650|-49000'] },
      // In the same postcode area, on the other side of the town.
      { name: 'calle de flores', addresses: 2, spots: ['75720|9610|-49000'] },
    ], 'ES')
    expect([...joined]).toEqual([['calle de las flores', 'calle las flores']])
    expect([...joinSmallWords([{ name: 'avinguda diagonal', addresses: 2, spots: ['08019|1|1'] }, { name: 'avenida diagonal', addresses: 9, spots: ['08019|1|1'] }], 'ES')]).toEqual([['avinguda diagonal', 'avenida diagonal']])
    expect(joinSmallWords([{ name: 'rue paix', addresses: 1, spots: ['75002|1|1'] }, { name: 'rue de la paix', addresses: 2, spots: ['75002|1|1'] }], 'FR').size).toBe(0)
  })

  it('joins a Greek avenue written with its word and without, where the houses stand together (#473)', () => {
    expect(['leof kifisou', 'leoforos kifisou', 'ionias leof', 'leof 1', 'parodos leof kifisou', 'plateia kyprou'].map(name => withoutSmallWords(name, 'GR')))
      .toEqual(['kifisou', 'kifisou', 'ionias', 'leof 1', 'parodos leof kifisou', 'plateia kyprou'])
    // Kifisou of the same municipality is an avenue here, and Dimokratias a street on the other side of it.
    expect([...joinSmallWords([
      { name: 'leof kifisou', addresses: 71, spots: ['GR|19004|11845', 'GR|19005|11845'] },
      { name: 'kifisou', addresses: 111, spots: ['GR|19006|11845', 'GR|19005|11846', 'GR|19020|11845'] },
      { name: 'leoforos dimokratias', addresses: 5, spots: ['GR|19004|11845'] },
      { name: 'dimokratias', addresses: 36, spots: ['GR|19040|11800'] },
    ], 'GR')]).toEqual([['leof kifisou', 'kifisou']])
    expect(fullestSpelling('Κηφισού', ['Κηφισού', 'Λεωφ. Κηφισού'], 'GR')).toBe('Λεωφ. Κηφισού')
    expect(fullestSpelling('Λεωφόρος Κηφισού', ['Κηφισού', 'Λεωφ. Κηφισού'], 'GR')).toBe('Λεωφόρος Κηφισού')
    expect(fullestSpelling('Κηφισού', ['Κηφισού', 'Κηφισου'], 'GR')).toBe('Κηφισού')
    // A few houses do not make an avenue of a street.
    const shown = (avenue: number): string => fullestSpelling('Μεγ. Αλεξάνδρου', ['Λεωφόρος Μεγ. Αλεξάνδρου', 'Μεγ. Αλεξάνδρου'], 'GR', new Map([['Λεωφόρος Μεγ. Αλεξάνδρου', avenue], ['Μεγ. Αλεξάνδρου', 158]]))
    expect([7, 9].map(shown)).toEqual(['Μεγ. Αλεξάνδρου', 'Λεωφόρος Μεγ. Αλεξάνδρου'])
  })

  it('knows a house behind the street from a street called after one (#435)', () => {
    expect(withoutHouseName('rua 5 de outubro casa das hortencias')).toEqual(['rua 5 de outubro'])
    expect(withoutHouseName('rua mina anexo')).toEqual(['rua mina'])
    expect(withoutHouseName('rua direita caixa postal 81')).toEqual(['rua direita'])
    expect(withoutHouseName('travessa do casal casa 2')).toEqual(['travessa do casal'])
    expect(withoutHouseName('rua nova casa 5 anexo')).toEqual(['rua nova', 'rua nova casa 5'])
    for (const name of ['rua quinta da igreja', 'travessa quinta seca', 'rua vale casal', 'rua alto da casa nova', 'rua velha caixa agua', 'rua direita patio 11', 'rua casa branca'])
      expect(withoutHouseName(name)).toEqual([])
  })

  it('puts a villa on its street in Portugal, and leaves an estate a street of its own (#435)', () => {
    const spots = ['4100|1|1']
    const names = [
      { name: 'rua das flores', addresses: 40, spots },
      { name: 'rua flores casa azul', addresses: 1, spots },
      { name: 'rua das flores casa azul', addresses: 2, spots },
      { name: 'rua das flores casa 5 anexo', addresses: 1, spots: ['4100|2|1'] },
      { name: 'rua das flores casa 5', addresses: 2, spots },
      // An estate, a villa elsewhere, and one whose street the town does not have.
      { name: 'rua das flores vila rosa', addresses: 9, spots },
      // The flats of one villa.
      { name: 'rua das flores vila judite', addresses: 9, houses: 1, spots },
      { name: 'rua das flores casa do mar', addresses: 1, spots: ['4100|9|1'] },
      { name: 'rua do sol casa 1', addresses: 1, spots },
      // A villa on a street with one house of its own.
      { name: 'travessa do poco', addresses: 1, spots },
      { name: 'travessa poco casa do poco', addresses: 1, spots },
    ]
    expect(Object.fromEntries(joinSmallWords(names, 'PT'))).toEqual({
      'rua flores casa azul': 'rua das flores', 'rua das flores casa azul': 'rua das flores', 'rua das flores casa 5': 'rua das flores', 'rua das flores casa 5 anexo': 'rua das flores', 'rua das flores vila judite': 'rua das flores', 'travessa poco casa do poco': 'travessa do poco',
    })
    expect(joinSmallWords([{ name: 'calle flores', addresses: 40, spots }, { name: 'calle flores casa azul', addresses: 1, spots }], 'ES').size).toBe(0)
  })

  it('shows a Portuguese street by its whole name', () => {
    expect(fullestSpelling('Rua Mina', ['Rua Mina', 'Rua Mina Casa da Avó'], 'PT')).toBe('Rua Mina')
    expect(fullestSpelling('Rua Amoreiras', ['Rua Amoreiras', 'Rua das Amoreiras'], 'PT')).toBe('Rua das Amoreiras')
    expect(fullestSpelling('Rua Amélia Rey Colaço', ['Rua Amélia Rey Colaço', 'Rua de Amélia Rey Colaço'], 'PT')).toBe('Rua Amélia Rey Colaço')
    expect(fullestSpelling('Calle Parra', ['Calle Parra', 'Calle la Parra'], 'ES')).toBe('Calle Parra')
  })

  it('makes one street of both, with every house once, found by either name', async () => {
    const rows: Array<[string, string, string, string, number, number]> = [
      ['a1', 'Rua Amoreiras', '1', '2550-368', 39.2338, -9.0655],
      ['a2', 'Rua Amoreiras', '3', '2550-368', 39.2339, -9.0655],
      ['a3', 'Rua Amoreiras', '5', '2550-368', 39.2340, -9.0655],
      // The same house under the other name, and one that only has that name.
      ['b1', 'Rua das Amoreiras', '3', '2550-368', 39.23392, -9.0655],
      ['b2', 'Rua das Amoreiras', '7', '2550-369', 39.2341, -9.0655],
      // The same name in another postcode area of the municipality.
      ['c1', 'Rua da Amoreiras', '1', '2560-001', 39.3338, -9.0655],
    ]
    const stage = join(root, 'stage', 'country=PT')
    mkdirSync(stage, { recursive: true })
    const values = rows.map(([id, street, number, postcode, lat, lon]) =>
      `('reg-pt', ${lit(id)}, 'PT', NULL::VARCHAR, NULL::VARCHAR, 'Lamas', NULL::VARCHAR, ${lit(postcode)}, ${lit(street)}, ${lit(number)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'rooftop', false, NULL::VARCHAR)`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'reg.parquet')}' (FORMAT parquet)`)
    const { report } = await conflateCountry({ buildDir: root, country: 'PT', sources: sourceTable([{ slug: 'reg-pt', provider: 'national' }]) })
    expect(report).toMatchObject({ rowsIn: 6, addresses: 5, streets: 2, respelled: 1 })
    const streets = await Array.fromAsync(duckdbRows<{ street_fold: string, numbers: string[] }>(`SELECT street_fold, list(number ORDER BY number) AS numbers FROM read_parquet('${conflatedFile(root, 'PT')}') WHERE NOT duplicate GROUP BY street_id, street_fold ORDER BY street_fold`))
    expect(streets).toEqual([{ street_fold: 'rua amoreiras', numbers: ['1', '3', '5', '7'] }, { street_fold: 'rua da amoreiras', numbers: ['1'] }])
  })

  it('makes one avenue of its houses with the word and without, though none has a postcode (#473)', async () => {
    const rows: Array<[string, string, string | null, number, number]> = [
      ['a1', 'Λεωφ. Κηφισού', '71', 37.9921, 23.6901],
      ['a2', 'Λεωφ. Κηφισού', '73', 37.9925, 23.6902],
      ['b1', 'Κηφισού', '72', 37.9922, 23.6904],
      ['b2', 'Κηφισού', '74', 37.9926, 23.6905],
      // The same house by the other name, and a street called so at the other end of the town.
      ['b3', 'Κηφισού', '73', 37.9925, 23.6902],
      ['c1', 'Λεωφ. Δημοκρατίας', '1', 37.9921, 23.6901],
      ['c2', 'Δημοκρατίας', '9', 38.0321, 23.7301],
      // One house of 25 calls it an avenue.
      ...Array.from({ length: 24 }, (_, i): [string, string, string, number, number] => [`d${i}`, 'Σωκράτους', String(i + 1), 38.0001 + i / 100_000, 23.7001]),
      ['e1', 'Λεωφ. Σωκράτους', '25', 38.0004, 23.7001],
    ]
    const dir = join(root, 'avenue')
    const stage = join(dir, 'stage', 'country=GR')
    mkdirSync(stage, { recursive: true })
    const values = rows.map(([id, street, number, lat, lon]) =>
      `('reg-gr', ${lit(id)}, 'GR', NULL::VARCHAR, NULL::VARCHAR, 'Αιγάλεω', NULL::VARCHAR, NULL::VARCHAR, ${lit(street)}, ${number ? lit(number) : 'NULL::VARCHAR'}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'rooftop', false, NULL::VARCHAR)`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'reg.parquet')}' (FORMAT parquet)`)
    await conflateCountry({ buildDir: dir, country: 'GR', sources: sourceTable([{ slug: 'reg-gr', provider: 'national' }]) })
    const streets = await Array.fromAsync(duckdbRows<{ numbers: string[], names: string[] }>(`SELECT list_sort(list(number)) AS numbers, list_sort(list(DISTINCT street)) AS names FROM read_parquet('${conflatedFile(dir, 'GR')}') WHERE NOT duplicate GROUP BY street_id ORDER BY len(numbers) DESC, names`))
    expect(streets.map(street => street.numbers.length).sort((a, b) => b - a)).toEqual([25, 4, 1, 1])
    expect(streets.find(street => street.numbers.length === 4)).toEqual({ numbers: ['71', '72', '73', '74'], names: ['Κηφισού', 'Λεωφ. Κηφισού'] })
    const { report } = await clusterCountry({ buildDir: dir, country: 'GR' })
    const docs = new TextDecoder().decode(zstdDecompressSync(readFileSync(report.docsFile))).trim().split('\n').map(line => JSON.parse(line) as { d_street: string, n_addr: number })
    expect(docs.filter(doc => doc.n_addr > 1).map(doc => [doc.d_street, doc.n_addr]).sort()).toEqual([['Λεωφόρος Κηφισού', 4], ['Σωκράτους', 25]])
  })

  it('keeps the name of a villa or a house that is there twice (#435)', async () => {
    const rows: Array<[string, string, string | null, number, number]> = [
      ['a1', 'Rua José Régio', '148', 38.72992, -8.96812],
      // The street without a number, and the villa 64 m from it.
      ['a2', 'Rua José Régio', null, 38.73122, -8.96902],
      ['a3', 'Rua José Régio Casa da Courela', null, 38.73065, -8.96858],
      // The street's own row again is still one.
      ['a4', 'Rua José Régio', null, 38.73122, -8.96902],
      // One house under both names: once, and it keeps the other name.
      ['b1', 'Rua Mina', '3', 38.73500, -8.96900],
      ['b2', 'Rua da Mina', '3', 38.73501, -8.96900],
    ]
    const dir = join(root, 'villa')
    const stage = join(dir, 'stage', 'country=PT')
    mkdirSync(stage, { recursive: true })
    const values = rows.map(([id, street, number, lat, lon]) =>
      `('reg-pt', ${lit(id)}, 'PT', NULL::VARCHAR, NULL::VARCHAR, 'São Francisco', NULL::VARCHAR, '2890-314', ${lit(street)}, ${number ? lit(number) : 'NULL::VARCHAR'}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'rooftop', false, NULL::VARCHAR)`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'reg.parquet')}' (FORMAT parquet)`)
    const { report } = await conflateCountry({ buildDir: dir, country: 'PT', sources: sourceTable([{ slug: 'reg-pt', provider: 'national' }]) })
    expect(report).toMatchObject({ rowsIn: 6, addresses: 2, streets: 2, duplicatesRemoved: 2 })
    const names = await Array.fromAsync(duckdbRows<{ names: string[] }>(`SELECT list_sort(list_distinct(list_concat(list(street), list(street_alt) FILTER (WHERE street_alt IS NOT NULL)))) AS names FROM read_parquet('${conflatedFile(dir, 'PT')}') WHERE NOT duplicate GROUP BY street_fold ORDER BY 1`))
    expect(names.map(row => row.names)).toEqual([['Rua José Régio', 'Rua José Régio Casa da Courela'], ['Rua Mina', 'Rua da Mina']])
  })

  it('leaves out a village that few streets have, where a place near them is called so (#489)', () => {
    const places = placesNear([
      { name: 'Cap Ferret', lat: 44.0, lng: -1.0 }, { name: 'Somió', lat: 44.0, lng: -1.0 }, { name: 'Torre a Mare', lat: 44.0, lng: -1.0 }, { name: 'Santa Maria', lat: 44.0, lng: -1.0 },
      { name: 'Triandría', lat: 44.0, lng: -1.0 }, { name: 'Rouillas-Bas', lat: 44.0, lng: -1.0 }, { name: 'Est', lat: 44.0, lng: -1.0 }, { name: 'Pyla', lat: 45.0, lng: -1.0 },
    ])
    const at = ['33950|22001|-500']
    const name = (written: string, addresses = 9, spots = at) => ({ name: written, addresses, spots })
    const joined = (country: string, ...names: ReturnType<typeof name>[]): Record<string, string> => Object.fromEntries(joinSmallWords(names, country, places))
    expect(joined('FR', name('rue des pluviers'), name('rue des pluviers cap ferret'))).toEqual({ 'rue des pluviers cap ferret': 'rue des pluviers' })
    expect(joined('FR', name('rue du puits'), name('rue du puits rouillas bas'))).toEqual({ 'rue du puits rouillas bas': 'rue du puits' })
    expect(joined('IT', name('via roma'), name('via roma torre a mare'))).toEqual({ 'via roma torre a mare': 'via roma' })
    expect(joined('ES', name('camino acebos'), name('camino acebos somio'))).toEqual({ 'camino acebos somio': 'camino acebos' })
    // Greece writes no kind, so a name may have one word.
    expect(joined('GR', name('polytechneiou', 9, ['GR|22001|-500']), name('polytechneiou triandria', 9, ['GR|22001|-500']))).toEqual({ 'polytechneiou triandria': 'polytechneiou' })
    // A side street, a place far off or with no such name, a word that is no name of a village, and a street elsewhere.
    expect(joined('FR', name('rue du tertre'), name('rue du tertre est'))).toEqual({})
    expect(joined('FR', name('avenue des alizes'), name('avenue des alizes pyla'))).toEqual({})
    expect(joined('ES', name('calle major'), name('calle major de dalt'))).toEqual({})
    expect(joined('ES', name('diseminados'), name('diseminados fuente del pino'), name('diseminados somio'))).toEqual({})
    expect(joined('FR', name('rue des pluviers', 9, ['33950|23000|-500']), name('rue des pluviers cap ferret'))).toEqual({})
    // Five side streets called alike are no village either (Milazzo, Monte di Procida).
    const five = ['capri', 'dei gigli', 'roma', 'croci', 'filomarino']
    for (const lane of ['vico i', 'iii traversa', 'casa parrocchiale'])
      expect(joined('IT', ...five.flatMap(street => [name(`via ${street}`), name(`via ${street} ${lane}`)]))).toEqual({})
    // No address of Italy has a postcode yet when streets get their keys (#482).
    expect(spotSql('IT', 's')).toStartWith(`'IT' || '|'`)
    // The places of a country whose streets have no village behind them are not asked.
    expect(joined('PT', name('rua da fonte'), name('rua da fonte triandria'))).toEqual({})
    expect(writesVillages('GR') && writesVillages('FR') && !writesVillages('PT') && !writesVillages('US')).toBe(true)
  })

  it('shows a street without a village of several words (#489)', () => {
    expect(fullestSpelling('Rue des Pluviers Cap Ferret', ['Rue des Pluviers', 'Rue des Pluviers Cap Ferret'], 'FR')).toBe('Rue des Pluviers')
    expect(fullestSpelling('Πολυτεχνείου (Τριανδρία)', ['Πολυτεχνείου', 'Πολυτεχνείου (Τριανδρία)'], 'GR')).toBe('Πολυτεχνείου')
    expect(fullestSpelling('Via Roma Torre a Mare', ['Via Roma Torre a Mare'], 'IT')).toBe('Via Roma Torre a Mare')
  })

  it('leaves the village behind a French commune\'s streets out, where many have it (#481)', () => {
    const streets = ['alizes', 'sarcelles', 'bouvreuils', 'arbousiers', 'pins'].map(name => `avenue des ${name}`)
    const at = (i: number): string => `33115|${22000 + 10 * i}|-600`
    const names = [
      ...streets.flatMap((name, i) => [{ name, addresses: 24, spots: [at(i)] }, { name: `${name} pyla`, addresses: 20, spots: [at(i)] }]),
      // A street of its own: far from the other, the other end of one, or without a plain one.
      { name: 'rue de la gare', addresses: 9, spots: ['33260|21900|-590'] },
      { name: 'rue de la gare pyla', addresses: 9, spots: [at(1)] },
      ...streets.map((name, i) => ({ name: `${name} prolongee`, addresses: 9, spots: [at(i)] })),
      { name: 'square floreal pyla', addresses: 9, spots: [at(2)] },
    ]
    expect([...joinSmallWords(names, 'FR')]).toEqual(streets.map(name => [`${name} pyla`, name]))
    // Four of them may be chance.
    expect(joinSmallWords(names.slice(2), 'FR').size).toBe(0)
    expect(fullestSpelling('Avenue des Alizés Pyla', ['Avenue des Alizés', 'Avenue des Alizés Pyla'], 'FR')).toBe('Avenue des Alizés')
    expect(fullestSpelling('Rue de la Gare', ['Rue de la Gare', 'Rue de la gare'], 'FR')).toBe('Rue de la Gare')
  })

  it('has every house of such a street once, shown without the village', async () => {
    const rows = ['des Alizés', 'des Sarcelles', 'des Pins', 'des Dunes', 'du Garoulet'].flatMap((name, i) => ['Avenue ' + name, `Avenue ${name} Pyla`].flatMap((street, j) =>
      [1, 3, 5 + 2 * j].map((number): [string, string, string, number, number] => [`${i}-${j}-${number}`, street, String(number), 44.58 + i / 100 + number / 10_000, -1.20])))
    const dir = join(root, 'village')
    const stage = join(dir, 'stage', 'country=FR')
    mkdirSync(stage, { recursive: true })
    const values = rows.map(([id, street, number, lat, lon]) =>
      `('ban-fr', ${lit(id)}, 'FR', NULL::VARCHAR, NULL::VARCHAR, 'La Teste-de-Buch', NULL::VARCHAR, '33115', ${lit(street)}, ${lit(number)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'rooftop', false, NULL::VARCHAR)`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'reg.parquet')}' (FORMAT parquet)`)
    const conflated = await conflateCountry({ buildDir: dir, country: 'FR', sources: sourceTable([{ slug: 'ban-fr', provider: 'national' }]) })
    expect(conflated.report).toMatchObject({ rowsIn: 30, addresses: 20, streets: 5 })
    const { report } = await clusterCountry({ buildDir: dir, country: 'FR' })
    const docs = new TextDecoder().decode(zstdDecompressSync(readFileSync(report.docsFile))).trim().split('\n').map(line => JSON.parse(line) as { d_street: string, n_addr: number, name: string, name_alt?: string[] })
    expect(docs.map(doc => [doc.d_street, doc.n_addr]).sort()).toEqual([['Avenue des Alizés', 4], ['Avenue des Dunes', 4], ['Avenue des Pins', 4], ['Avenue des Sarcelles', 4], ['Avenue du Garoulet', 4]])
    expect(docs.find(doc => doc.d_street === 'Avenue des Pins')!.name_alt).toEqual(expect.arrayContaining([expect.stringMatching(/ pyla$/)]))
  })

  it('is found by either name', () => {
    const at = { lat: 39.2339, lon: -9.0655, min_lat: 39.2338, min_lon: -9.0655, max_lat: 39.2341, max_lon: -9.0655 }
    const doc = toDocument({ id: '1', country: 'PT', street: 'Rua Amoreiras', spellings: ['Rua Amoreiras', 'Rua das Amoreiras'], locality: 'Lamas', region: null, postcode: '2550-368', localities: ['Lamas'], postal_cities: null, districts: null, regions: null, postcodes: ['2550-368'], n_addr: 4, locality_addresses: 5, source: 'reg-pt', ...at })
    expect(doc.d_street).toBe('Rua das Amoreiras')
    expect([doc.name, ...doc.name_alt]).toEqual(expect.arrayContaining(['rua das amoreiras', 'rua amoreiras']))
  })

  it('finds a villa by its name, on the street, and leads its old id there (#435)', () => {
    const base = { country: 'PT', locality: 'Lamas', region: null, postcode: '2550-368', localities: ['Lamas'], postal_cities: null, districts: null, regions: null, postcodes: ['2550-368'], locality_addresses: 90, capitals: false, source: 'reg-pt' }
    const whole = { lat: 39.2339, lon: -9.0655, min_lat: 39.2320, min_lon: -9.0670, max_lat: 39.2350, max_lon: -9.0640 }
    const one = { lat: 39.2340, lon: -9.0650, min_lat: 39.2340, min_lon: -9.0650, max_lat: 39.2340, max_lon: -9.0650 }
    const document = (row: Partial<DocumentRow>): StreetDocument => {
      const { location: [lat, lng], bbox, ...doc } = toDocument({ ...base, ...whole, id: '1', street: 'Rua 5 de Outubro', n_addr: 40, ...row })
      return { id: doc.id, kind: 'street', name: doc.name, name_alt: doc.name_alt, locality: doc.locality, country: doc.country, importance: doc.importance, location: { lat, lng }, bbox }
    }
    const villa = 'Rua 5 de Outubro Casa das Hortências'
    const after = document({ n_addr: 41, spellings: ['Rua 5 de Outubro', villa] })
    expect(after.name).toBe('rua 5 de outubro')
    expect(after.name_alt).toContain('rua 5 de outubro casa das hortencias')
    const { redirects } = computeRedirects([document({}), document({ id: '2', street: villa, n_addr: 1, ...one })], [after], new Map(), { today: '2026-12-28', tombstoneDays: 90 })
    expect(redirects.get('2')?.successor).toBe('1')
  })

  it('leads the id of a spelling that is gone to the street it is part of', () => {
    const base = { country: 'ES', locality: 'Lucena', region: null, postcode: '14900', localities: ['Lucena'], postal_cities: null, districts: null, regions: null, postcodes: ['14900'], locality_addresses: 90, source: 'reg-es' }
    const whole = { lat: 37.41, lon: -4.485, min_lat: 37.408, min_lon: -4.487, max_lat: 37.412, max_lon: -4.483 }
    // One house, on a hundredth of the street's ground.
    const one = { lat: 37.4115, lon: -4.4835, min_lat: 37.4115, min_lon: -4.4835, max_lat: 37.4115, max_lon: -4.4835 }
    const document = (row: Partial<DocumentRow>): StreetDocument => {
      const { location: [lat, lng], bbox, ...doc } = toDocument({ ...base, ...whole, id: '1', street: 'Calle Parra', n_addr: 67, ...row })
      return { id: doc.id, kind: 'street', name: doc.name, name_alt: doc.name_alt, locality: doc.locality, country: doc.country, importance: doc.importance, location: { lat, lng }, bbox }
    }
    const before = [document({}), document({ id: '2', street: 'Calle la Parra', n_addr: 1, ...one })]
    const after = [document({ n_addr: 68, spellings: ['Calle Parra', 'Calle la Parra'] })]
    const { redirects } = computeRedirects(before, after, new Map(), { today: '2026-12-28', tombstoneDays: 90 })
    expect(redirects.get('2')?.successor).toBe('1')
  })
})
