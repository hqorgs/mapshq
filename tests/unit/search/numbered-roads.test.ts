import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../../app/Data/Clustering'
import { numberedRoadForms } from '../../../app/Search/numberedRoads'

describe('the names of a numbered road in the United States (#362)', () => {
  it('knows each way a highway is written, whichever the register has', () => {
    for (const name of ['united states hwy 22', 'us hwy 22', 'us 22', 'us rte 22']) {
      const forms = [name, ...numberedRoadForms(name, 'NJ')]
      for (const typed of ['us hwy 22', 'us 22', 'hwy 22', 'rte 22']) expect(forms).toContain(typed)
      expect(new Set(forms).size).toBe(forms.length)
    }
    expect(numberedRoadForms('cr 103', 'FL')).toEqual(['county rd 103', 'county hwy 103', 'county rte 103', 'co rd 103'])
    expect(numberedRoadForms('fm 1314', 'TX')).toContain('farm to market rd 1314')
    expect(numberedRoadForms('interstate 35', 'TX')).toEqual(['i 35', 'ih 35', 'interstate hwy 35'])
  })

  it('names a main road by its state, but no federal or county road', () => {
    expect(numberedRoadForms('sr 44', 'FL')).toEqual(expect.arrayContaining(['fl 44', 'fl hwy 44', 'state rd 44', 'hwy 44']))
    expect(numberedRoadForms('hwy 481', 'MS')).toEqual(expect.arrayContaining(['ms 481', 'us 481', 'state hwy 481']))
    // `ct` and `co` are street words.
    expect(numberedRoadForms('state rte 9', 'CT').some(form => form.startsWith('ct'))).toBe(false)
    expect(numberedRoadForms('state rte 9', null)).toContain('sr 9')
    expect(numberedRoadForms('us hwy 1', 'FL').concat(numberedRoadForms('cr 1', 'FL')).some(form => form.startsWith('fl'))).toBe(false)
  })

  it('keeps the words around the number', () => {
    expect(numberedRoadForms('w sr 434', 'FL')).toContain('w state rd 434')
    expect(numberedRoadForms('w i h 20', 'TX')).toContain('w interstate 20')
    expect(numberedRoadForms('s interstate 35', 'TX')).toContain('s ih 35')
    expect(numberedRoadForms('old hwy 26', 'KY')).toContain('old us 26')
    expect(numberedRoadForms('united states hwy 90a w', 'TX')).toContain('us 90a w')
    expect(numberedRoadForms('fm 1960 rd w', 'TX')).toContain('farm to market 1960 rd w')
    expect(numberedRoadForms('county hwy mm', 'WI')).toContain('county rd mm')
  })

  it('finds an Arkansas county road that has the county\'s name (#368)', () => {
    for (const name of ['craighead 534 rd', 'craighead 534', 'baxter county 534 rd', 'polk rd 534', 'st francis 534 rd', 'craighead rd 534'])
      expect(numberedRoadForms(name, 'AR'), name).toEqual(expect.arrayContaining(['county rd 534', 'cr 534', 'co rd 534']))
    expect(numberedRoadForms('lee rd 137', 'AL')).toContain('county rd 137')
    for (const [name, state] of [['madison 8501', 'WI'], ['lee rd 137', 'FL'], ['union 5 st', 'AR'], ['washington ave', 'AR'], ['grant 5 dr', 'AR']] as const)
      expect(numberedRoadForms(name, state), name).toEqual([])
    expect(numberedRoadForms('arkansas 5', 'AR').some(form => form.startsWith('county'))).toBe(false)
  })

  it('knows township, private, ranch, forest and reservation roads (#368)', () => {
    expect(numberedRoadForms('twp rd 581', 'OH')).toEqual(expect.arrayContaining(['township rd 581', 'tr 581']))
    expect(numberedRoadForms('tr 366', 'OH')).toEqual(expect.arrayContaining(['township rd 366', 'twp rd 366']))
    expect(numberedRoadForms('w twp 30', 'OH')).toContain('w township rd 30')
    expect(numberedRoadForms('private rd 4422', 'TX')).toContain('pr 4422')
    expect(numberedRoadForms('ranch rd 620 n', 'TX')).toEqual(expect.arrayContaining(['rm 620 n', 'ranch to market rd 620 n']))
    expect(numberedRoadForms('usfs rd 7175', 'WA')).toEqual(expect.arrayContaining(['forest rd 7175', 'forest service rd 7175']))
    expect(numberedRoadForms('bureau of indian affairs rte 7', 'ND')).toEqual(expect.arrayContaining(['bia 7', 'indian rte 7']))
    expect(numberedRoadForms('state loop 1604 w', 'TX')).toContain('loop 1604 w')
    for (const [name, form] of [['st rt 132', 'sr 132'], ['rt 422', 'us 422'], ['cord 231', 'county rd 231'], ['county state aid hwy 6', 'cr 6'], ['county rd n3101', 'cr n3101'], ['f m 2019', 'fm 2019'], ['tr542', 'tr 542'], ['rt422 e', 'us 422 e']] as const)
      expect(numberedRoadForms(name, 'OH'), name).toContain(form)
  })

  it('knows farm roads, a state\'s full name, `No` before the number and Navajo routes (#384)', () => {
    expect(numberedRoadForms('farm rd 132', 'MO')).toEqual(['fr 132'])
    expect(numberedRoadForms('w farm rd 132', 'MO')).toEqual(['w fr 132'])
    expect(numberedRoadForms('farm rd 1960', 'TX')).toEqual(expect.arrayContaining(['fm 1960', 'farm to market rd 1960']))
    for (const [name, state, form] of [['texas state hwy 19', 'TX', 'sh 19'], ['kentucky 89', 'KY', 'ky 89'], ['old kentucky hwy 89', 'KY', 'old ky 89'], ['n carolina hwy 20', 'NC', 'nc 20'], ['north carolina 20', 'NC', 'nc hwy 20'], ['county rd no 5', 'NY', 'cr 5'], ['navajo rte 12', 'AZ', 'indian rte 12']] as const)
      expect(numberedRoadForms(name, state), name).toContain(form)
    // Another state's name is a street's, and so is a name with a street type behind the number.
    for (const [name, state] of [['kentucky 89', 'TN'], ['texas 3 ave', 'TX'], ['farm rd', 'MO'], ['kentucky ave', 'KY'], ['no name rd', 'KY']] as const)
      expect(numberedRoadForms(name, state), name).toEqual([])
  })

  it('leaves names that only look like one alone', () => {
    for (const name of ['us 1 ave', 'sr 5 blvd', 'hwy a', 'highway park dr', 'county line rd', 'state st', '5 ave', 'ave i', 'rte des lacs', 'interstate park rd', 'private rd sw 53rd st', 'forest rd', 'twp line rd', 'loop rd', 'indian creek rd', 'park rd 37'])
      expect(numberedRoadForms(name, 'NY')).toEqual([])
  })

  it('indexes the street under them, and shows the register\'s own', () => {
    const row = {
      id: '44', street: 'United States Highway 22', locality: 'North Plainfield', region: 'NJ', postcode: '07060',
      localities: ['North Plainfield'], postal_cities: null, districts: null, regions: ['NJ'], postcodes: ['07060'],
      lat: 40.62, lon: -74.43, min_lon: -74.44, min_lat: 40.61, max_lon: -74.42, max_lat: 40.63, n_addr: 120, locality_addresses: 8000, source: 'reg',
    }
    const doc = toDocument({ ...row, country: 'US' })
    expect(doc.d_street).toBe('United States Highway 22')
    expect(doc.name).toBe('united states hwy 22')
    expect(doc.name_alt).toEqual(expect.arrayContaining(['us 22', 'us hwy 22', 'rte 22']))
    const canadian = toDocument({ ...row, country: 'CA', region: 'ON', street: 'Highway 22' })
    expect(canadian.d_street).toBe('Highway 22')
    expect(canadian.name_alt).toEqual(expect.arrayContaining(['rte 22', 'on 22']))
    expect(canadian.name_alt).not.toContain('us 22')
  })

  it('finds a road that is named by its number alone (#405)', () => {
    expect(numberedRoadForms('84', 'FL')).toEqual(expect.arrayContaining(['hwy 84', 'state rd 84', 'state hwy 84', 'us hwy 84', 'county rd 84', 'fl 84']))
    expect(numberedRoadForms('84th st', 'FL')).toEqual([])
  })
})
