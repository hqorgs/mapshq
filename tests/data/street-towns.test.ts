import type { StreetTown, TownCell } from '../../app/Data/StreetTowns'
import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { describe, expect, it } from 'bun:test'
import { toPlaceDocument } from '../../app/Data/Places'
import { LEAST_STREETS, placesOfTowns, townsOfCells } from '../../app/Data/StreetTowns'

let id = 0
const place = (name: string, country: string, lat: number, lng: number, region?: string): StreetImportDocument =>
  toPlaceDocument({ id: ++id, name, ascii: name, alternates: [], lat, lng, feature: 'PPL', country, admin1: '', population: 5_000, timezone: '' }, region, `geonames-${country.toLowerCase()}`)
const town = (name: string, country: string, lat: number, lng: number, over: Partial<StreetTown> = {}): StreetTown =>
  ({ country, region: '', town: name, source: 'overture', lat, lng, streets: 100, houses: 2_000, ...over })
const cell = (over: Partial<TownCell>): TownCell =>
  ({ country: 'FR', region: '', town: 'Saint-Martin', source: 'ban', row: 900, col: 40, lat: 45.01, lng: 2.01, streets: 10, houses: 100, ...over })

describe('the towns streets give (#419)', () => {
  it('are one where their squares meet, and two where the name is used twice', () => {
    const towns = townsOfCells([cell({}), cell({ row: 902, lat: 45.11, streets: 30 }), cell({ row: 960, lat: 48.01, streets: 7 }), cell({ row: 700, streets: LEAST_STREETS - 1 })])
    expect(towns.map(t => [t.lat, t.streets, t.houses])).toEqual([[45.11, 40, 200], [48.01, 7, 100]])
  })

  it('count a square once where two sources share it', () => {
    expect(townsOfCells([cell({}), cell({ source: 'other', streets: 12 })])).toMatchObject([{ streets: 22, houses: 200, source: 'other' }])
  })
})

describe('a town no place is called (#419)', () => {
  it('is a place of its own, in its neighbour’s region and as large as its houses make it', () => {
    const rossano = place('Rossano', 'IT', 39.576, 16.635, 'Calabria')
    const { added, named } = placesOfTowns([town('Corigliano-Rossano', 'IT', 39.6, 16.52, { houses: 20_000 }), town('Rossano', 'IT', 39.576, 16.635)], [rossano])
    expect(named).toEqual([])
    expect(added).toMatchObject([{ kind: 'place', name: 'corigliano rossano', d_street: 'Corigliano-Rossano', d_region: 'Calabria', region: ['calabria'], source: 'overture', location: [39.6, 16.52] }])
    expect(added[0]!.importance).toBeGreaterThan(rossano.importance)
  })

  it('gives its name to the place at its middle that has part of it, or a fuller one', () => {
    const weiden = place('Weiden', 'DE', 49.677, 12.163, 'Bavaria')
    const tecamac = place('Tecámac de Felipe Villanueva', 'MX', 19.713, -98.968)
    const { added, named } = placesOfTowns([town('Weiden in der Oberpfalz', 'DE', 49.675, 12.16), town('Tecámac', 'MX', 19.7, -98.98)], [weiden, tecamac])
    expect(added).toEqual([])
    expect(named.map(n => [n.town.town, n.place.d_street]).sort()).toEqual([['Tecámac', 'Tecámac de Felipe Villanueva'], ['Weiden in der Oberpfalz', 'Weiden']])
    expect(weiden.name_alt).toContain('weiden in der oberpfalz')
    expect(weiden.locality).toContain('weiden in der oberpfalz')
    expect(weiden.d_street).toBe('Weiden')
  })

  it('leaves a neighbour alone that streets name too', () => {
    const hempstead = place('Hempstead', 'US', 40.706, -73.619, 'New York')
    const { added } = placesOfTowns([town('North Hempstead', 'US', 40.76, -73.64), town('Hempstead', 'US', 40.706, -73.619)], [hempstead])
    expect(added.map(d => d.d_street)).toEqual(['North Hempstead'])
    expect(hempstead.name_alt).not.toContain('north hempstead')
  })

  it('adds nothing for a town that is known, misspelt or none at all', () => {
    const places = [place('Clifton', 'US', 31.78, -97.58, 'Texas'), place('Kerrville', 'US', 30.05, -99.14, 'Texas')]
    const none = ['Clifton', 'Chifton', 'Bosque County', 'Unincorporated', 'County of Bosque', '76634'].map(name => town(name, 'US', 31.78, -97.58))
    expect(placesOfTowns(none, places)).toEqual({ added: [], named: [] })
  })

  it('is one place however often it is written', () => {
    const { added } = placesOfTowns([town('Mauges-sur-Loire', 'FR', 47.36, -0.99, { region: 'PDL' }), town('MAUGES SUR LOIRE', 'FR', 47.36, -0.98, { streets: 20 })], [])
    expect(added.map(d => d.d_street)).toEqual(['Mauges-sur-Loire'])
  })
})
