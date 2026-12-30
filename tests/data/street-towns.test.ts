import type { StreetTown, TownCell } from '../../app/Data/StreetTowns'
import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { describe, expect, it } from 'bun:test'
import { toPlaceDocument } from '../../app/Data/Places'
import { divisionsNamed, LEAST_STREETS, placesOfTowns, townsOfCells } from '../../app/Data/StreetTowns'

let id = 0
const place = (name: string, country: string, lat: number, lng: number, region?: string, population = 5_000): StreetImportDocument =>
  toPlaceDocument({ id: ++id, name, ascii: name, alternates: [], lat, lng, feature: 'PPL', country, admin1: '', population, timezone: '' }, region, `geonames-${country.toLowerCase()}`)
const town = (name: string, country: string, lat: number, lng: number, over: Partial<StreetTown> = {}): StreetTown =>
  ({ country, region: '', town: name, source: 'overture', lat, lng, streets: 100, houses: 2_000, parts: [{ lat, lng }], ...over })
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
    // São João dos Montes, misread from a form. Maine's townships are named so.
    expect(placesOfTowns([town('S4O Joho dos Montes', 'PT', 38.94, -9.03)], [])).toEqual({ added: [], named: [] })
    expect(placesOfTowns([town('T1 R9 Wels', 'US', 45.8, -69.1)], []).added).toHaveLength(1)
  })

  it('takes half a name for a town only where the list of places has one', () => {
    const none = ['North', 'Fort', 'Nb', 'Os', 'Green Twp Area 1', 'Linn County Park'].map(name => town(name, 'US', 31.78, -97.58))
    expect(placesOfTowns(none, [])).toEqual({ added: [], named: [] })
    // A village of Upper Austria is called so.
    expect(placesOfTowns([town('Au', 'AT', 48.2, 14.6)], []).added.map(d => d.d_street)).toEqual(['Au'])
  })

  it('is the city it is named after, however far its suburbs reach', () => {
    const [houston, cork] = [place('Houston', 'US', 29.763, -95.363, 'Texas', 2_300_000), place('Cork', 'IE', 51.898, -8.471, 'Munster', 120_000)]
    const suburbs = town('Houston', 'US', 29.93, -95.6, { houses: 880_000, parts: [{ lat: 29.93, lng: -95.6 }, { lat: 29.76, lng: -95.36 }] })
    // No street of these is within 20 km, but the city is larger than they are, and in the same province.
    const far = town('Cork', 'IE', 51.7, -8.9, { streets: 9, houses: 10 })
    expect(placesOfTowns([suburbs, far], [houston, cork, place('Clonakilty', 'IE', 51.62, -8.88, 'Munster')])).toEqual({ added: [], named: [] })
    // Iceland's farms are filed under a town 60 km off, some in the next region.
    const farms = town('Selfoss', 'IS', 64.3, -20.2, { streets: 6, houses: 0 })
    expect(placesOfTowns([farms], [place('Selfoss', 'IS', 63.933, -21, 'South', 8_000), place('Reykholt', 'IS', 64.18, -20.44, 'West')])).toEqual({ added: [], named: [] })
  })

  it('is no county or district, which answers for itself', () => {
    const isDivision = divisionsNamed([{ country: 'US', code: 'US.NE.153', name: 'Sarpy County' }, { country: 'GB', name: 'East Devon District' }, { country: 'GB', code: 'GB.ENG.C3', name: 'Derby' }])
    const { added } = placesOfTowns([town('Sarpy', 'US', 41.1, -96.1, { region: 'NE' }), town('Sarpy', 'US', 45.9, -107.1, { region: 'MT' }), town('East Devon', 'GB', 50.75, -3.2), town('City of Derby', 'GB', 52.92, -1.47)], [], isDivision)
    expect(added.map(d => d.location[0])).toEqual([45.9])
  })

  it('is no British county by its Welsh name, its half or its two towns', () => {
    const isDivision = divisionsNamed(['Pembrokeshire', 'Sir Powys', 'Vale of Glamorgan', 'The Scottish Borders', 'Torfaen County Borough', 'District of Rutland', 'Suffolk'].map(name => ({ country: 'GB', name })))
    const counties = ['Sir Benfro - Pembrokeshire', 'Powys', 'Bro Morgannwg - the Vale of Glamorgan', 'Scottish Borders', 'Torfaen', 'Rutland', 'East Suffolk', 'Folkestone and Hythe']
    expect(counties.filter(name => !isDivision('GB', '', name))).toEqual([])
    expect(placesOfTowns(counties.map(name => town(name, 'GB', 52, -3)), [], isDivision).added).toEqual([])
    expect(['Perton', 'Cogry / Kilbride', 'West Ardsley'].filter(name => isDivision('GB', '', name))).toEqual([])
  })

  it('is a known town by a register’s word behind it, or in the genitive', () => {
    const [george, truseliai] = [place('St. George', 'US', 37.104, -113.584, 'Utah'), place('Trušeliai', 'LT', 55.73, 21.21)]
    const { added, named } = placesOfTowns([town('St George', 'US', 37.104, -113.584), town('St George City', 'US', 37.06, -113.55), town('Trušelių k.', 'LT', 55.73, 21.22), town('Vilkiškių k.', 'LT', 54.6, 25.5)], [george, truseliai])
    expect(added).toEqual([])
    expect(named.map(n => [n.town.town, n.place.d_street]).sort()).toEqual([['St George City', 'St. George'], ['Trušelių k.', 'Trušeliai']])
  })

  it('is the large place at its middle that no street names, by whatever name', () => {
    const { added, named } = placesOfTowns([town('\'s-Gravenhage', 'NL', 52.075, 4.3, { streets: 3_115, houses: 317_714 })], [place('Den Haag', 'NL', 52.0767, 4.2986, 'South Holland', 474_000), place('Zorgvliet', 'NL', 52.09, 4.29)])
    expect(added).toEqual([])
    expect(named.map(n => n.place.d_street)).toEqual(['Den Haag'])
  })

  it('is not the village at its middle that has a name of its own', () => {
    const rotnes = place('Rotnes', 'NO', 60.06, 10.87, 'Akershus', 9_000)
    const { added, named } = placesOfTowns([town('Nittedal', 'NO', 60.061, 10.871)], [rotnes])
    expect(named).toEqual([])
    expect(added.map(d => d.d_street)).toEqual(['Nittedal'])
  })

  it('is not the old village next to the new one', () => {
    const { added } = placesOfTowns([town('Great Bradley', 'GB', 52.15, 0.44)], [place('Bradley', 'GB', 52.12, 0.48)])
    expect(added.map(d => d.d_street)).toEqual(['Great Bradley'])
  })

  it('is two places where two villages of a region have its name, each with its own id (build 2026-12-16.20)', () => {
    const villages = [town('Stefanówka', 'PL', 51.955793, 20.875688, { streets: 12, houses: 100 }), town('Stefanówka', 'PL', 52.183257, 21.312543, { streets: 9, houses: 200 })]
    const { added } = placesOfTowns(villages, [])
    expect(added.map(d => d.location[0])).toEqual([51.955793, 52.183257])
    expect(new Set(added.map(d => d.id)).size).toBe(2)
    // The first keeps the id it has without the other.
    expect(added[0]!.id).toBe(placesOfTowns(villages.slice(0, 1), []).added[0]!.id)
  })

  it('is one place however often it is written', () => {
    const { added } = placesOfTowns([town('Mauges-sur-Loire', 'FR', 47.36, -0.99, { region: 'PDL' }), town('MAUGES SUR LOIRE', 'FR', 47.36, -0.98, { streets: 20 })], [])
    expect(added.map(d => d.d_street)).toEqual(['Mauges-sur-Loire'])
  })
})
