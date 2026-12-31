import type { GeoParams } from '../../../app/Search/params'
import { describe, expect, it } from 'bun:test'
import { BigTowns } from '../../../app/Search/BigTowns'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { foldText } from '../../../app/Search/normalize'
import { profileFor } from '../../../app/Search/profiles'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { sampleDocuments } from '../../fixtures/sample'

const attribution = (sources: readonly string[]): string => sources.length ? `Data: ${sources.join(', ')}` : ''
const params = (extra: Partial<GeoParams> = {}): GeoParams => ({ limit: 5, ...extra })
const CONFIG = { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 }

const without = (q: string, country = 'MX'): string[] => (buildHypotheses(q, { countries: [country] })[0]!.withoutNeighbourhood ?? []).map(({ text }) => text)

describe('a neighbourhood behind the house number (#434)', () => {
  it('ends at a comma, the postcode or the region', () => {
    expect(without('Calle Durango 200, Roma Norte, 06700 Cuauhtémoc, CDMX')).toEqual(['calle durango 06700 cuauhtemoc ciudad de mexico', 'calle durango cuauhtemoc ciudad de mexico'])
    expect(without('Durango 200, Col. Roma Norte, Ciudad de México')).toEqual(['durango ciudad de mexico'])
    expect(without('calle durango 200 roma norte cdmx')).toEqual(['calle durango norte ciudad de mexico', 'calle durango ciudad de mexico'])
    expect(without('durango 200 roma norte mexico city').at(-1)).toBe('durango ciudad de mexico')
  })

  it('leaves at least a town, a region or a postcode', () => {
    expect(without('avenida chapultepec 100 americana guadalajara')).toEqual(['ave chapultepec guadalajara'])
    expect(without('durango 200 cuauhtemoc')).toEqual([])
    expect(without('durango 200')).toEqual([])
    expect(without('durango roma norte cdmx')).toEqual([])
  })

  it('is only looked for where addresses have one', () => {
    expect(without('Calle Mayor 5, Centro, 28013 Madrid', 'ES')).toEqual([])
  })

  it('drops a Philippine barangay between the street and the city (#406)', async () => {
    expect(without('88 Kalye Mabini, Brgy. Poblacion, Makati', 'PH')).toEqual(['kalye mabini makati'])
    expect(without('88 kalye mabini brgy poblacion makati', 'PH')).toContain('kalye mabini makati')
    expect(without('6766 Ayala Ave, Brgy. San Lorenzo, Makati 1226', 'PH')).toEqual(['ayala ave makati 1226', 'ayala ave makati'])
    expect(without('Ayala Ave, Brgy. San Lorenzo, Makati', 'PH')).toEqual(['ayala ave makati'])
    // A pure barangay query keeps its barangay untouched.
    expect(without('Brgy. Poblacion, Makati', 'PH')).toEqual([])

    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const phDoc = (id: string, kind: 'street' | 'place', shown: string, town: string, region: string, importance = 500_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor('PH')!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country: 'PH', locality: [foldText(town)], region: [foldText(region)], postcodes: [], importance, display: { street: shown, locality: town, region } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('ph-brgy')
    await index.import('ph-brgy', [
      phDoc('9201', 'street', 'Kalye Mabini', 'Makati', 'Metro Manila', 500_000),
      phDoc('9202', 'street', 'Ayala Avenue', 'Makati', 'Metro Manila', 600_000),
      phDoc('9203', 'place', 'Makati', 'Makati', 'Metro Manila', 900_000),
    ])
    await index.activate('ph-brgy')
    const first = async (q: string) => (await suggest({ q, params: params({ countries: ['PH'] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await first('88 kalye mabini brgy poblacion makati')).toBe('mhq:street:9201')
    expect(await first('88 Kalye Mabini, Brgy. Poblacion, Makati')).toBe('mhq:street:9201')
    expect(await first('6766 Ayala Ave, Brgy. San Lorenzo, Makati')).toBe('mhq:street:9202')
  })

  it('drops Philippine cross-street clauses and matches 1-edit city typos (#406)', async () => {
    expect(without('Rizal Ave cor. Recto Ave, Manila', 'PH')).toContain('rizal ave manila')
    expect(without('rizal ave cor recto ave manial', 'PH')).toContain('rizal ave manial')
    expect(without('EDSA cor Julia Vargas Ave, Ortigas Center, Mandaluyong', 'PH')).toEqual(
      expect.arrayContaining(['edsa cor julia vargas ave mandaluyong', 'edsa mandaluyong']),
    )

    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const phDoc = (id: string, shown: string, town: string, importance: number, addresses: number) => {
      const { name, alt } = canonicalStreet(shown, profileFor('PH')!)
      return { ...base, id, kind: 'street' as const, name, name_alt: alt, country: 'PH', locality: [foldText(town)], region: ['metro manila', 'ncr'], postcodes: [], importance, addresses, display: { street: shown, locality: town, region: 'Metro Manila' } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('ph-cor')
    await index.import('ph-cor', [
      phDoc('9301', 'Rizal Avenue', 'Manila', 500_000, 43),
      phDoc('9302', 'Rizal Ave. corner Carriedo Street', 'Manila', 50_000, 2),
      phDoc('9303', 'EDSA', 'Mandaluyong', 600_000, 99),
    ])
    await index.activate('ph-cor')
    const first = async (q: string) => (await suggest({ q, params: params({ countries: ['PH'] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await first('rizal ave cor recto ave manila')).toBe('mhq:street:9301')
    expect(await first('rizal ave cor recto ave manial')).toBe('mhq:street:9301')
    expect(await first('rzial ave cor recto ave manila')).toBe('mhq:street:9301')
    expect(await first('EDSA cor Julia Vargas Ave, Ortigas Center, Mandaluyong')).toBe('mhq:street:9303')
  })

  it('finds the street typed, in the place typed', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, region: string, postcodes: string[], importance = 500_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor('MX')!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country: 'MX', locality: [foldText(town)], region: [foldText(region)], postcodes, importance, display: { street: shown, locality: town, region } }
    }
    const documents = [
      doc('9101', 'street', 'Calle Durango', 'Cuauhtémoc', 'Ciudad de México', ['06700']),
      doc('9102', 'street', 'Calle Cuauhtémoc', 'Durango', 'Durango', ['34000'], 900_000),
      doc('9103', 'street', 'Avenida Chapultepec', 'Guadalajara', 'Jalisco', ['44160']),
      doc('9104', 'place', 'Guadalajara', 'Guadalajara', 'Jalisco', [], 950_000),
      doc('9105', 'street', 'Calle Durango', 'Mexicali', 'Baja California', ['21000'], 900_000),
      doc('9106', 'street', 'Calle Roma Norte', 'Toluca', 'México', ['50000'], 900_000),
      // Has every word typed, so nothing is left out.
      doc('9107', 'street', 'Calle Colima', 'Roma Norte', 'Sonora', ['83000']), doc('9108', 'street', 'Calle Colima', 'Hermosillo', 'Sonora', ['83000'], 900_000),
    ]
    const index = new MemoryStreetIndex()
    await index.createRelease('colonia')
    await index.import('colonia', documents)
    await index.activate('colonia')
    const towns = new BigTowns(documents.filter(d => d.kind === 'place'))
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['MX'] }) }, { index, store: null, towns, attribution }, CONFIG)).body.results[0]?.id
    for (const [q, id] of [
      ['Calle Durango 200, Roma Norte, 06700 Cuauhtémoc, CDMX', 'street:9101'],
      ['Calle Durango 200, Roma Norte, 06760 Cuauhtémoc, CDMX', 'street:9101'],
      ['calle durango 200 roma norte cdmx', 'street:9101'],
      ['Durango 200, Col. Roma Norte, Ciudad de México', 'street:9101'],
      ['durango 200 roma cuauhtemoc', 'street:9101'],
      ['avenida chapultepec 100 americana guadalajara', 'street:9103'],
      ['calle colima 5 roma norte sonora', 'street:9107'],
    ] as const)
      expect([q, await find(q)]).toEqual([q, `mhq:${id}`])
  })
})
