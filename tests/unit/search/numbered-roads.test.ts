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

  it('leaves names that only look like one alone', () => {
    for (const name of ['us 1 ave', 'sr 5 blvd', 'hwy a', 'highway park dr', 'county line rd', 'state st', '5 ave', 'ave i', 'rte des lacs', 'interstate park rd'])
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
    expect(toDocument({ ...row, country: 'CA', region: 'ON', street: 'Highway 22' }).name_alt).not.toContain('us 22')
  })
})
