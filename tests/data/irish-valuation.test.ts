import type { ValuationRow } from '../../app/Data/IrishValuation'
import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { IRISH_COUNCILS, IRISH_VALUATION_SOURCE, prepareIrishValuation, readValuationAddress, valuationTowns } from '../../app/Data/IrishValuation'
import { mappingForSource, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { stagedFile, stageCountry } from '../../app/Data/Staging'
import matrixJson from '../../database/data/coverage-matrix.json'

setDefaultTimeout(60_000)

const read = (...lines: string[]): string | null => {
  const found = readValuationAddress(Object.fromEntries(lines.map((line, i) => [`Address${i + 1}`, line])) as ValuationRow)
  return found && [found.number ?? '-', found.street, ...found.places].join(' | ')
}

describe('Ireland\'s valuation list (#381)', () => {
  let dir = ''
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-irish-valuation-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('has a cleared licence row and stages for Ireland only', () => {
    const row = (matrixJson as CoverageMatrix).sources.find(s => s.slug === IRISH_VALUATION_SOURCE)
    expect(row).toMatchObject({ country: 'IE', licenceRow: 'S86', licenseSpdx: 'CC-BY-4.0', shareAlike: false })
    expect(mappingForSource({ slug: IRISH_VALUATION_SOURCE, provider: 'national' })?.name).toBe('ie-valuation')
    expect(SOURCE_MAPPINGS['ie-valuation']!.sourceSlugs('GB')).toEqual([])
    expect(new Set(IRISH_COUNCILS).size).toBe(31)
  })

  it('reads the street, the number on the door and the places behind them', () => {
    expect(read('5 AILESBURY ROAD', 'DUBLIN 4')).toBe('5 | Ailesbury Road | DUBLIN')
    expect(read('25 CONNOLLY STREET', 'CLONAKILTY', 'COUNTY CORK')).toBe('25 | Connolly Street | CLONAKILTY')
    expect(read('Unit 2', '35 Georges Street Upper', 'Dun Laoghaire', 'Co. Dublin')).toBe('35 | Georges Street Upper | Dun Laoghaire')
    expect(read('119', 'Oliver Plunkett Street', 'Cork City')).toBe('119 | Oliver Plunkett Street | Cork')
    expect(read('Main St', 'Aughrim', 'Ballinasloe', 'Co. Galway')).toBe('- | Main Street | Aughrim | Ballinasloe')
    expect(read('24b MAIN STREET', 'BALLYBOFEY/STRANORLAR', 'CO DONEGAL')).toBe('24B | Main Street | BALLYBOFEY | STRANORLAR')
    expect(read('LOCAL NO/MAP REF: 5B/1', 'GLENKEEN', 'MILFORD')).toBeNull()
    expect(read('12 (Gr Fl) Fitzwilliam Square', 'Wicklow')).toBe('12 | Fitzwilliam Square | Wicklow')
    expect(read('25B Woodstock Street/Barrack Street', 'Athy')).toBe('25B | Woodstock Street | Athy')
    expect(read('NA - Address Not Available')).toBeNull()
  })

  it('takes a note on the property from before the street, whole or cut in two (#430)', () => {
    expect(read('12 (Gr Flr, Rear) Leeson Street Upper', 'Dublin 4')).toBe('12 | Leeson Street Upper | Dublin')
    expect(read('Flr) Leeson Street Upper', 'Dublin 4')).toBe('- | Leeson Street Upper | Dublin')
    expect(read('Clontarf Place) Henry Street', 'Limerick')).toBe('- | Henry Street | Limerick')
    expect(read('(Inc. Pt. Main Street', 'Ballybunion')).toBe('- | Main Street | Ballybunion')
    expect(read('(KNOWN LOCALLY AS MALAHIDE ROAD', 'DUBLIN 17')).toBe('- | Malahide Road | DUBLIN')
    expect(read('7 Fl Main Street', 'Kinnegad')).toBe('7 | Main Street | Kinnegad')
    expect(read('Gr.fl. New Antrim Street', 'Castlebar')).toBe('- | New Antrim Street | Castlebar')
    expect(read('FLR FRONT SHOP OLIVER PLUNKETT STREET', 'MULLINGAR')).toBe('- | Oliver Plunkett Street | MULLINGAR')
    expect(read('Local Main Street', 'Tipperary')).toBe('- | Main Street | Tipperary')
    expect(read('!A St Lawrence Road', 'Clontarf')).toBe('1A | St Lawrence Road | Clontarf')
    expect(read('!2 St Lawrence Road', 'Clontarf')).toBe('12 | St Lawrence Road | Clontarf')
    expect(read('4', 'Flr) Leeson Street Upper', 'Dublin 4')).toBe('4 | Leeson Street Upper | Dublin')
    expect(read('4', '(Inc. Pt. Main Street', 'Ballybunion')).toBe('4 | Main Street | Ballybunion')
    expect(read('12', 'Gr.fl. New Antrim Street', 'Castlebar')).toBe('12 | New Antrim Street | Castlebar')
    expect(read('4th Floor Leeson Street Upper', 'Dublin 4')).toBe('- | Leeson Street Upper | Dublin')
    expect(read('(Pt. of Main Street', 'Ballybunion')).toBe('- | Main Street | Ballybunion')
    expect(read('4 Shop Street', 'Tuam')).toBe('4 | Shop Street | Tuam')
    for (const [line, street] of [
      ['5 - Grd. Flr. Charles Street Upper', '5 | Charles Street Upper'], ['12/ a Main Street', '12A | Main Street'], ['12/B Dyke Gate Lane', '12B | Dyke Gate Lane'],
      ['3 - Gr. Fl. Left Market Square', '3 | Market Square'], ['3 - Supermarket Main Street', '3 | Main Street'], ['& 14 Main Street', '- | Main Street'],
      ['. Leitrim Place', '- | Leitrim Place'], ['(Incl. Barrow Street', '- | Barrow Street'], ['12 Gnd Flr High Street', '12 | High Street'], ['Grfloor Left Main Street', '- | Main Street'],
      ['Ist Flr Rear Abbey Street', '- | Abbey Street'], ['[Rear of] Terenure Road East', '- | Terenure Road East'], ['6 [Station Road] Main Street', '6 | Main Street'],
      ['\'The Market Cafe\' Kennedy Street', '- | Kennedy Street'], ['8 \'O\' Market Square', '8 | Market Square'], ['FLR Lord Edward St OR Ivy Street', '- | Lord Edward Street'],
      ['10-12 Main Street', '10 | Main Street'], ['7 O\'Connell Street', '7 | O\'Connell Street'], ['5 St. Mary\'s Road', '5 | St. Mary\'s Road'], ['9 Rear Lane', '9 | Rear Lane'],
    ])
      expect(read(line!, 'Navan')).toBe(`${street} | Navan`)
    expect(read('9 Front Street', 'Tuam')).toBe('9 | Front Street | Tuam')
  })

  it('takes what is left of a note from behind the lots (#430)', () => {
    expect(read('3AB/2 GR.FL CHURCH ROAD', 'GREYSTONES/DELGANY')).toBe('- | Church Road | GREYSTONES | DELGANY')
    expect(read('51 FLR 1 GLADSTONE STREET', 'CLONMEL')).toBe('51 | Gladstone Street | CLONMEL')
    expect(read('46 FLR 0 MAIN STREET NORTH', 'WEXFORD')).toBe('46 | Main Street North | WEXFORD')
    expect(read('14-17 (0 & -1). LEITRIM PLACE', 'WICKLOW')).toBe('14 | Leitrim Place | WICKLOW')
    expect(read('22 PT GERALD GRIFFIN ST LOWER', 'LIMERICK')).toBe('22 | Gerald Griffin Street Lower | LIMERICK')
    expect(read('PT HIGH STREET', 'KILLARNEY')).toBe('- | High Street | KILLARNEY')
    expect(read('Rear Main Street', 'Donegal')).toBe('- | Main Street | Donegal')
    expect(read('Off Main Street', 'Swords')).toBe('- | Main Street | Swords')
    // Several houses for one.
    expect(read('6 TO 9 ABBEY STREET', 'WICKLOW')).toBe('6 | Abbey Street | WICKLOW')
    expect(read('53-57/4 St Kieran Street', 'Kilkenny')).toBe('53 | St Kieran Street | Kilkenny')
    expect(read('10 11A MAIN STREET', 'BRAY')).toBe('10 | Main Street | BRAY')
    expect(read('21/UNIT 7 (GR FL) DENNY STREET', 'TRALEE')).toBe('21 | Denny Street | TRALEE')
    expect(read('IN6 ASHE STREET', 'TRALEE')).toBe('6 | Ashe Street | TRALEE')
    expect(read('15 COURT HOUSE ROAD', 'LISTOWEL')).toBe('15 | Court House Road | LISTOWEL')
    // Streets that are called so.
    expect(read('4 Shop Street', 'Westport')).toBe('4 | Shop Street | Westport')
    expect(read('4 Front Street', 'Ardee')).toBe('4 | Front Street | Ardee')
    expect(read('PT 9 HARSTONGE STREET', 'LIMERICK')).toBe('9 | Harstonge Street | LIMERICK')
    expect(read('IN 46A (GR FL) MAIN STREET', 'CASTLEISLAND')).toBe('46A | Main Street | CASTLEISLAND')
    expect(read('6 Part Lane', 'Naas')).toBe('6 | Part Lane | Naas')
  })

  it('takes no lot number of the valuer for a house', () => {
    expect(read('43.44/1    (LOCAL NO 26) TRIMGATE STREET', 'NAVAN', 'CO. MEATH')).toBe('26 | Trimgate Street | NAVAN')
    expect(read('1AD MAIN STREET', 'VIRGINIA', 'CO. CAVAN')).toBe('- | Main Street | VIRGINIA')
    expect(read('Main Street (Lot 83)', 'Headford', 'Galway')).toBe('- | Main Street | Headford | Galway')
    expect(read('1.2 HATCH STREET UPPER', 'DUBLIN 2')).toBe('- | Hatch Street Upper | DUBLIN')
  })

  it('finds the town by the gazetteer, by what many write, and by the neighbours', () => {
    const at = (places: string[], lat: number, lng: number): { street: string, places: string[], lat: number, lng: number } => ({ street: 'Main Street', places, lat, lng })
    const gazetteer = [{ name: 'Aughrim', lat: 53.303, lng: -8.316 }, { name: 'Ballinasloe', lat: 53.331, lng: -8.219 }, { name: 'Dublin', lat: 53.349, lng: -6.26 }, { name: 'Rathmines', lat: 53.322, lng: -6.265 }]
    const [village, suburb, neighbour, far, ...port] = valuationTowns([
      at(['AUGHRIM', 'Ballinasloe'], 53.304, -8.317),
      at(['Rathmines', 'Dublin'], 53.323, -6.266),
      at([], 53.3045, -8.318),
      at(['Aughrim'], 51.9, -8.4),
      ...Array.from({ length: 12 }, (_, i) => at(['DUN LAOGHAIRE'], 53.294 + i / 10_000, -6.134)),
    ], gazetteer)
    expect(village).toEqual({ locality: 'Aughrim', postalCity: 'Ballinasloe' })
    expect(suburb).toEqual({ locality: 'Dublin', postalCity: 'Rathmines' })
    expect(neighbour).toEqual(village!)
    expect(far).toBeUndefined()
    expect(port.every(town => town?.locality === 'Dun Laoghaire')).toBe(true)
  })

  it('writes one row per house, moved to WGS 84, and stages it as approximate', async () => {
    const asked: string[] = []
    const property = (Address1: string, Address2: string, Xitm: number, Yitm: number): ValuationRow => ({ Address1, Address2, Address3: 'CO. GALWAY', Xitm, Yitm })
    const get = (async (url: string) => {
      asked.push(url)
      if (url.includes('Townlands'))
        return Response.json({ features: Array.from({ length: 48_000 }, (_, i) => ({ attributes: { English_Na: `T${i}`, ID: i + 1 }, geometry: { x: -8, y: 53 } })) })
      if (url.includes('Centres_of_Population'))
        return Response.json({ features: Array.from({ length: 1_900 }, (_, i) => ({ attributes: { English_Na: i ? `Nowhere ${i}` : 'BALLINASLOE', ID: null }, geometry: { x: -8.219, y: i ? 40 : 53.331 } })) })
      return Response.json([
        property('10 DUNLO STREET', 'BALLINASLOE', 585_400, 731_100), property('10 Dunlo St', 'Ballinasloe', 585_410, 731_100),
        // One number at two ends of the town says nothing.
        property('12 DUNLO STREET', 'BALLINASLOE', 585_400, 731_100), property('12 DUNLO STREET', 'BALLINASLOE', 586_400, 731_100),
        property('MAIN STREET', 'BALLINASLOE', 585_700, 731_200), { ...property('5 MAIN STREET', 'BALLINASLOE', 0, 0), Xitm: null },
      ])
    }) as unknown as typeof fetch
    const options = { version: '2026-12-27', fetch: get, kept: null, councils: ['GALWAY COUNTY COUNCIL'], pauseMs: 0 }
    const input = await prepareIrishValuation({ ...options, dir: join(dir, 'one'), least: 5 })
    expect(asked[0]).toContain('Fields=Address%2CITM&LocalAuthority=GALWAY+COUNTY+COUNCIL')
    const rows = await Array.fromAsync(duckdbRows<{ street: string, number: string | null, locality: string, lat: number, lon: number }>(`SELECT * FROM read_parquet('${input}') ORDER BY street, number`))
    expect(rows.filter(r => r.number).map(r => [r.street, r.number, r.locality])).toEqual([['Dunlo Street', '10', 'Ballinasloe']])
    expect(new Set(rows.map(r => r.street))).toEqual(new Set(['Dunlo Street', 'Main Street']))
    expect(rows[0]!.lat).toBeCloseTo(53.33, 1)
    expect(rows[0]!.lon).toBeCloseTo(-8.22, 1)

    const mapping = SOURCE_MAPPINGS['ie-valuation']!
    const { report } = await stageCountry({ buildDir: join(dir, 'build'), mapping, country: 'IE', version: '2026-12-27', input })
    expect(report).toMatchObject({ country: 'IE' })
    const staged = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT number, placement FROM read_parquet('${stagedFile(join(dir, 'build'), 'IE', 'ie-valuation')}') WHERE number IS NOT NULL`))
    expect(staged).toEqual([{ number: '10', placement: 'parcel' }])

    await expect(prepareIrishValuation({ ...options, dir: join(dir, 'few') })).rejects.toThrow('at least 60000 expected')
  })
})
