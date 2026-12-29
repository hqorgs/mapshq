import { describe, expect, it } from 'bun:test'
import { isCarrolltonBlock, northAmericanColumns, stripMissouriUnitKind } from '../../../app/Data/NorthAmericanNames'

describe('Missouri leading unit-kind stripping (#428)', () => {
  it('strips Apt, Ste, Rm, Trlr, Lot, Unit, and Bldg prefixes on Missouri rows', () => {
    const cases: Array<[string, string]> = [
      ['APT ROLLINS Road', 'ROLLINS Road'],
      ['Apt North William Street', 'North William Street'],
      ['Apt West Broadway', 'West Broadway'],
      ['Apt. West Broadway', 'West Broadway'],
      ['STE South MAIN Street', 'South MAIN Street'],
      ['Ste Forum Boulevard', 'Forum Boulevard'],
      ['Ste. Forum Boulevard', 'Forum Boulevard'],
      ['Suite East Broadway', 'East Broadway'],
      ['Trlr East BROADWAY', 'East BROADWAY'],
      ['Trlr Clark Lane', 'Clark Lane'],
      ['Rm Oak Ridge Road', 'Oak Ridge Road'],
      ['Lot Timber Creek Lane', 'Timber Creek Lane'],
      ['Unit West Ash Street', 'West Ash Street'],
      ['BLDG I-70 DRIVE NORTHWEST', 'I-70 DRIVE NORTHWEST'],
    ]
    for (const [input, expected] of cases)
      expect(stripMissouriUnitKind(input, 'MO')).toBe(expected)
  })

  it('keeps Ste Genevieve, single-word names, and all non-Missouri states intact', () => {
    const kept: Array<[string, string]> = [
      ['Ste Genevieve Avenue', 'MO'],
      ['Ste. Genevieve Avenue', 'MO'],
      ['Ste Marie Street', 'MO'],
      ['Ste Anne Road', 'MO'],
      ['Unit Road', 'MO'],
      ['Block House Road', 'MO'],
      ['Aptos Hill Road', 'MO'],
      ['Suite Life Circle', 'VA'],
      ['Unit Street', 'RI'],
      ['Block House Road', 'VA'],
      ['RM 1111', 'TX'],
      ['RM SERVICE ROAD', 'TX'],
      ['APT ROLLINS Road', 'KS'],
    ]
    for (const [street, region] of kept)
      expect(stripMissouriUnitKind(street, region)).toBe(street)
  })

  it('emits Missouri-scoped SQL guards in northAmericanColumns for US staging', () => {
    const [streetSql] = northAmericanColumns('US')
    expect(streetSql).toContain("region = 'MO'")
    expect(streetSql).toContain('apt|ste|suite|rm|trlr|lot|unit|bldg')
    expect(streetSql).toContain('genevieve|marie|anne')
  })
})

describe('Carrollton Texas block street guards (#430)', () => {
  it('detects Carrollton TX block placeholders across clean and raw locality variants', () => {
    expect(isCarrolltonBlock('Block Luna Road', 'TX', 'Carrollton')).toBe(true)
    expect(isCarrolltonBlock('Block Luna Road', 'tx', 'Carrollton, TX')).toBe(true)
    expect(isCarrolltonBlock('Block Luna Road', 'TX', 'CARROLLTON TX')).toBe(true)
    expect(isCarrolltonBlock('Block Luna Road', 'TX', 'CARROLLTON 75006')).toBe(true)
    expect(isCarrolltonBlock('Block Belt Line Road', 'TX', 'City of Carrollton')).toBe(true)
  })

  it('preserves real Block street names in Carrollton and other cities or states', () => {
    expect(isCarrolltonBlock('Block Parkview', 'TX', 'Carrollton')).toBe(true)
    expect(isCarrolltonBlock('Luna Road', 'TX', 'Carrollton')).toBe(false)
    expect(isCarrolltonBlock('Block St.', 'TX', 'Carrollton')).toBe(false)
    expect(isCarrolltonBlock('Block Road', 'TX', 'Carrollton')).toBe(false)
    expect(isCarrolltonBlock('Block Island Road', 'CT', 'Branford')).toBe(false)
    expect(isCarrolltonBlock('Block Island Road', 'TX', 'Dallas')).toBe(false)
    expect(isCarrolltonBlock('Block Luna Road', 'TX', 'Carrollton Hills')).toBe(false)
  })

  it('emits Carrollton TX block guards in both leading-number and standalone SQL branches', () => {
    const [streetSql] = northAmericanColumns('US')
    expect(streetSql).toContain('carrollton($|[, ]+(tx|texas|\\d{5})\\b)')
    const unnamedMatches = streetSql?.match(/THEN 'Unnamed Road'/g) ?? []
    expect(unnamedMatches.length).toBeGreaterThanOrEqual(2)
  })
})
