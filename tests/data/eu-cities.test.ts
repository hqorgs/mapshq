import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, readMappingSql } from '../../app/Data/sources'
import { EU_CITY_SLUGS, EU_CITY_SOURCES, euCityRules, prepareEuCities } from '../../app/Data/sources/eu-cities'
import matrixJson from '../../database/data/coverage-matrix.json'

setDefaultTimeout(60_000)

const feature = (properties: Record<string, unknown>, coordinates: unknown): unknown => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } })
const sofia = (over: Record<string, string>, coordinates = [23.32, 42.7]): unknown => feature({ rn: '1', region: 'Витоша', settlement: 'гр. София', lareaunit: '', block: '', street: '', streetnum: '', entrance: '', ...over }, coordinates)

describe('registers of European cities (#385)', () => {
  let dir = ''
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-eu-cities-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  async function read(country: string, key: string, answer: (url: string) => unknown): Promise<Array<Record<string, any>>> {
    const out = join(dir, `${country}-${key.replace('/', '-')}`)
    mkdirSync(out, { recursive: true })
    const source = EU_CITY_SOURCES[country]!.find(s => s.sourceKey === key)!
    const asked: string[] = []
    const file = await prepareEuCities(country, { version: '2026-12-27', dir: out, kept: null, sources: [{ ...source, minRows: 1 }], fetch: (async (url: string) => { asked.push(url); return Response.json(answer(url)) }) as unknown as typeof fetch })
    expect(asked.length).toBeGreaterThan(0)
    const sql = readMappingSql('eu-cities').replaceAll('{{input}}', `'${file}'`).replaceAll('{{country}}', `'${country}'`)
    return await Array.fromAsync(duckdbRows<Record<string, any>>(`SELECT * FROM (${sql}) ORDER BY source_id`))
  }

  it('has a cleared licence row, a credit and a mapping for each city', () => {
    for (const slug of EU_CITY_SLUGS) {
      const source = (matrixJson as CoverageMatrix).sources.find(s => s.slug === slug)
      expect(source, slug).toMatchObject({ provider: 'national', status: 'conditional', shareAlike: false })
      expect(source!.attributionText).toContain('CC BY')
      expect(mappingForSource({ slug, provider: 'national' })?.name).toBe('eu-cities')
    }
    expect(euCityRules('BG')).toEqual([{ pattern: 'bg/sofia', slug: 'bg-sofia' }])
    expect(euCityRules('SE')).toEqual([])
  })

  it('reads Sofia\'s streets, estates and villages, one row for a building', async () => {
    const rows = await read('BG', 'bg/sofia', () => ({ features: [
      sofia({ rn: '1', street: 'ул. Варна', streetnum: '12А', settlement: 'гр. Банкя' }),
      sofia({ rn: '2', street: 'бул. Витоша', streetnum: '5', entrance: 'Б' }),
      sofia({ rn: '3', street: 'бул. Витоша', streetnum: '5', entrance: 'А' }),
      sofia({ rn: '4', lareaunit: 'ж.к. Младост 1', block: '23' }),
      sofia({ rn: '5', street: 'пл. Славейков', streetnum: '4', settlement: 'гр. София, кв. Бенковски' }),
      sofia({ rn: '6', street: 'ул. Изгрев', streetnum: '3', settlement: 'с. Мало Бучино' }),
      sofia({ rn: '7', street: 'ул. Без номер' }),
      sofia({ rn: '8', lareaunit: 'ж.к. Дружба' }),
    ] }))
    expect(rows.map(r => [r.source_id, r.street, r.number, r.locality, r.postal_city, r.street_alt])).toEqual([
      ['1', 'Улица Варна', '12А', 'Банкя', null, 'Ulitsa Varna'],
      ['3', 'Булевард Витоша', '5', 'София', null, 'Bulevard Vitosha'],
      ['4', 'ж.к. Младост 1', '23', 'София', null, 'жк Младост 1'],
      ['5', 'Площад Славейков', '4', 'София', 'Бенковски', 'Ploshtad Slaveykov'],
      ['6', 'Улица Изгрев', '3', 'Мало Бучино', null, 'Ulitsa Izgrev'],
    ])
    expect(rows[0]).toMatchObject({ source_key: 'bg/sofia', country: 'BG', lat: 42.7, lon: 23.32, placement: 'entrance', unit: null })
  })

  it('reads a Greek municipality\'s numbers in degrees, from a point or a group of one', async () => {
    let asked = ''
    const rows = await read('GR', 'gr/keratsini', (url) => {
      asked = url
      return { features: [
        feature({ gid: 1, addr: 'ΟΔΟΣ ΠΡΟΠΟΝΤΙΔΟΣ', num: '31' }, [[480721.575, 4206840.971]]),
        feature({ gid: 2, addr: 'ΤΑΛΑΝΤΟΥ', num: '35 α' }, [480721.575, 4206840.971]),
        feature({ gid: 3, addr: 'ΤΑΛΑΝΤΟΥ', num: '0' }, [480721.575, 4206840.971]),
        feature({ gid: 4, addr: null, num: '3' }, [480721.575, 4206840.971]),
      ] }
    })
    expect(asked).toContain('srsName=EPSG%3A2100')
    expect(rows.map(r => [r.street, r.number, r.locality, r.postal_city])).toEqual([['ΠΡΟΠΟΝΤΙΔΟΣ', '31', 'Κερατσίνι - Δραπετσώνα', 'Κερατσίνι'], ['ΤΑΛΑΝΤΟΥ', '35 Α', 'Κερατσίνι - Δραπετσώνα', 'Κερατσίνι']])
    // Leoforos Kifisias in Chalandri.
    expect(Math.abs(rows[0]!.lat - 38.01)).toBeLessThan(0.01)
    expect(Math.abs(rows[0]!.lon - 23.78)).toBeLessThan(0.01)
  })

  it('takes the village and the postcode where the city gives them', async () => {
    const row = (gid: number, areaoikismosname: string, geodatanumber: string | null, geodatazipcode: string): unknown => feature({ gid, geodataname1: 'Ελύρου', geodatanumber, areaoikismosname, geodatazipcode }, [502087.8, 3928872.4])
    const rows = await read('GR', 'gr/chania', () => ({ features: [row(1, 'Χανιά', '12', '73135'), row(2, 'Σούδα (Χανίων)', '4', '0'), row(3, 'Χανιά', null, '73135')] }))
    expect(rows.map(r => [r.street, r.number, r.locality, r.postcode])).toEqual([['Ελύρου', '12', 'Χανιά', '73135'], ['Ελύρου', '4', 'Σούδα', null]])
  })

  it('puts a person\'s first name first, but leaves saints and kings, and drops Piraeus\' districts', async () => {
    const row = (gid: number, geodataname1: string): unknown => feature({ gid, geodataname1, geodatanumber: '1', areaoikismosname: 'Χανιά', geodatazipcode: null }, [502087.8, 3928872.4])
    const rows = await read('GR', 'gr/corfu', () => ({ features: ['Σκουλά Νικολάου', 'Πλατεία Θεοτόκη Γεωργίου', 'Αγίου Νικολάου', 'Βασιλέως Γεωργίου', 'Νικολάου Πλαστήρα', 'Ελύρου'].map((name, i) => row(i + 1, name)) }))
    expect(rows.map(r => r.street)).toEqual(['Νικολάου Σκουλά', 'Πλατεία Γεωργίου Θεοτόκη', 'Αγίου Νικολάου', 'Βασιλέως Γεωργίου', 'Νικολάου Πλαστήρα', 'Ελύρου'])
    const piraeus = await read('GR', 'gr/piraeus', () => ({ features: [feature({ id: 1, odos: 'ΚΑΛΛΕΡΓΗ (Ε Δ/ΣΜΑ)', arithmos: '163' }, [480721.575, 4206840.971])] }))
    expect(piraeus[0]!.street).toBe('ΚΑΛΛΕΡΓΗ')
  })
})
