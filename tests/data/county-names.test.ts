import { describe, expect, it } from 'bun:test'
import { countyOf } from '../../app/Data/CountyNames'

const names = (country: string, name: string, others: string[] = [], display: Record<string, string> = {}) =>
  countyOf({ country, name }, others.length || Object.keys(display).length ? { names: others, display } : undefined)

describe('the county a place is told by (#356)', () => {
  it('leaves out the word for the division, in each country', () => {
    const cases: Array<[string, string, string]> = [
      ['GB', 'Devon', 'devon'],
      ['GB', 'Borough of Torbay', 'torbay'],
      ['GB', 'Torfaen County Borough', 'torfaen'],
      ['IT', 'Provincia di Viterbo', 'viterbo'],
      ['ES', 'Provincia de Lugo', 'lugo'],
      ['ES', 'Province of Córdoba', 'cordoba'],
      ['FR', 'Côtes-d\'Armor', 'cotes d armor'],
      ['BE', 'Province du Hainaut', 'hainaut'],
      ['BE', 'Provincie Limburg', 'limburg'],
      ['NL', 'Gemeente Epe', 'epe'],
      ['CZ', 'Okres Tábor', 'tabor'],
      ['HR', 'Općina Tounj', 'tounj'],
      ['BG', 'Obshtina Garmen', 'garmen'],
      ['RO', 'Comuna Ocna Şugatag', 'ocna sugatag'],
      ['DK', 'Viborg Kommune', 'viborg'],
      ['EE', 'Räpina vald', 'rapina'],
      ['LV', 'Suntažu pagasts', 'suntazu'],
      ['PT', 'Tavira', 'tavira'],
    ]
    expect(cases.map(([country, name]) => names(country, name)?.names)).toEqual(cases.map(([, , county]) => [county]))
  })

  it('knows a Swedish municipality without its genitive', () => {
    expect(names('SE', 'Sandvikens Kommun')?.names).toEqual(['sandvikens', 'sandviken'])
  })

  it('shows an Irish county, and finds it as people write it', () => {
    const county = names('IE', 'An Cabhán', ['Cavan', 'An Cabhán'], { en: 'Cavan', ga: 'An Cabhán' })!
    expect(county.names).toEqual(['an cabhan', 'cavan', 'county an cabhan', 'co an cabhan', 'county cavan', 'co cavan'])
    expect(county.shown).toBe('Cavan')
    expect(names('IE', 'County Waterford')).toEqual({ names: ['waterford', 'county waterford', 'co waterford'], shown: 'Waterford' })
    expect(names('IE', 'Limerick City and County Council')?.shown).toBe('Limerick')
    expect(names('GB', 'Devon')?.shown).toBeUndefined()
  })

  it('shows Philippine provinces and normalizes NCR districts to Metro Manila (#406)', () => {
    expect(names('PH', 'Province of Bohol')).toEqual({ names: ['bohol'], shown: 'Bohol' })
    expect(names('PH', 'Province of Davao del Sur')).toEqual({ names: ['davao del sur'], shown: 'Davao del Sur' })
    expect(names('PH', 'Province of Cebu')).toEqual({ names: ['cebu'], shown: 'Cebu' })
    expect(names('PH', 'Southern Manila District')).toEqual({ names: ['metro manila', 'ncr'], shown: 'Metro Manila' })
    expect(names('PH', 'Capital District')).toEqual({ names: ['metro manila', 'ncr'], shown: 'Metro Manila' })
  })

  it('leaves a country alone where the state or canton is the one written', () => {
    expect(names('US', 'Brown County')).toBeUndefined()
    expect(names('DE', 'Regierungsbezirk Arnsberg')).toBeUndefined()
    expect(names('PL', 'Powiat grójecki')).toBeUndefined()
  })
})
