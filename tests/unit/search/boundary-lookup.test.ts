import type { BoundaryArea } from '../../../app/Data/Boundaries'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { Database } from 'bun:sqlite'
import { BOUNDARY_INDEX_SCHEMA, isoCodeFor, stageBoundariesSql, writeBoundaryIndex } from '../../../app/Data/Boundaries'
import { bandChains, crossesOddly, encodeChains, microdegrees } from '../../../app/Data/PolygonBands'
import { BoundaryLookup, parseLevels } from '../../../app/Search/Lookup/BoundaryLookup'
import { parseInclude } from '../../../app/Search/Lookup/include'

/** A closed rectangle ring, `[lng, lat]`. */
function box(west: number, south: number, east: number, north: number): Array<[number, number]> {
  return [[west, south], [east, south], [east, north], [west, north], [west, south]]
}

function area(id: string, subtype: BoundaryArea['subtype'], rings: Array<Array<[number, number]>>, extra: Partial<BoundaryArea> = {}): BoundaryArea {
  return { division_id: id, subtype, country: 'XA', region: 'XA-N', name: id, common: null, geometry: { type: 'Polygon', coordinates: rings }, ...extra }
}

// Written in no particular order, as the staged file comes.
const AREAS: BoundaryArea[] = [
  area('loc-b', 'locality', [box(2, 2, 4, 4)]),
  area('country-xa', 'country', [box(0, 0, 10, 10)], { name: 'Xanadu', common: { en: 'Xanadu', fr: 'Xanadou', 'pt-BR': 'Xanadu do Brasil' } }),
  area('region-n', 'region', [box(0, 5, 10, 10)]),
  area('region-s', 'region', [box(0, 0, 10, 5)], { region: 'XA-S' }),
  // Overlaps loc-b on [3, 4] x [2, 4]; the lower id answers there.
  area('loc-a', 'locality', [box(3, 2, 6, 4)]),
  // A lake (hole) in the county.
  area('county-1', 'county', [box(0, 0, 5, 5), box(1, 1, 1.5, 1.5)]),
  { division_id: 'hood-split', subtype: 'neighborhood', country: 'XA', region: 'XA-S', name: 'Split', common: null, geometry: { type: 'MultiPolygon', coordinates: [[box(2.1, 2.1, 2.2, 2.2)], [box(7, 7, 7.1, 7.1)]] } },
  // Another country, across bands far apart.
  area('country-yb', 'country', [box(-60, -50, -50, 40)], { country: 'YB', region: null, name: 'Ybor' }),
]

describe('boundary index', () => {
  let dir = ''
  let lookup: BoundaryLookup
  const levels = (lat: number, lng: number) => lookup.lookup(lat, lng).map(b => `${b.level}:${b.id}`)

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mapshq-boundaries-'))
    const report = await writeBoundaryIndex(AREAS, join(dir, 'boundaries.sqlite'), '2026-11-18.0')
    expect(report).toMatchObject({ divisions: 8, polygons: 9, version: '2026-11-18.0' })
    expect(report.coverage).toEqual({ XA: { country: 1, region: 2, county: 1, locality: 2, neighborhood: 1 }, YB: { country: 1 } })
    lookup = BoundaryLookup.open(join(dir, 'boundaries.sqlite'))
  })

  afterAll(() => {
    lookup.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('answers every level holding the point, country first', () => {
    expect(lookup.version).toBe('2026-11-18.0')
    expect(lookup.lookup(2.15, 2.15)).toEqual([
      { level: 'country', id: 'country-xa', name: 'Xanadu', iso_code: 'XA' },
      { level: 'region', id: 'region-s', name: 'region-s', iso_code: 'XA-S' },
      { level: 'county', id: 'county-1', name: 'county-1', iso_code: null },
      { level: 'locality', id: 'loc-b', name: 'loc-b', iso_code: null },
      { level: 'neighborhood', id: 'hood-split', name: 'Split', iso_code: null },
    ])
  })

  it('reads holes, multipolygon parts and far-off bands', () => {
    expect(levels(1.25, 1.25)).toEqual(['country:country-xa', 'region:region-s'])
    expect(levels(7.05, 7.05)).toEqual(['country:country-xa', 'region:region-n', 'neighborhood:hood-split'])
    expect(levels(-45, -55)).toEqual(['country:country-yb'])
    expect(levels(35, -55)).toEqual(['country:country-yb'])
  })

  it('gives overlapping areas of one level to the lower id, whatever the write order', () => {
    expect(levels(3, 3.5)).toContain('locality:loc-a')
    expect(levels(3, 2.5)).toContain('locality:loc-b')
    expect(levels(3, 5)).toContain('locality:loc-a')
  })

  it('answers nothing outside every area, and at the poles', () => {
    expect(lookup.lookup(20, 20)).toEqual([])
    expect(lookup.lookup(90, 0)).toEqual([])
    expect(lookup.lookup(-90, 0)).toEqual([])
  })

  it('keeps only the levels asked for', () => {
    expect(lookup.lookup(2.15, 2.15, { levels: new Set(['country', 'locality']) }).map(b => b.level)).toEqual(['country', 'locality'])
    expect(lookup.lookup(2.15, 2.15, { levels: new Set(['microhood']) })).toEqual([])
  })

  it('names areas in the requested language where the data has it', () => {
    const name = (language?: string) => lookup.lookup(2.15, 2.15, { levels: new Set(['country']), ...(language ? { language } : {}) })[0]!.name
    expect(name()).toBe('Xanadu')
    expect(name('fr')).toBe('Xanadou')
    expect(name('fr-CA')).toBe('Xanadou')
    expect(name('pt-br')).toBe('Xanadu do Brasil')
    expect(name('de')).toBe('Xanadu')
  })

  it('lists each country\'s levels from the build', () => {
    expect(lookup.levelsFor('xa')).toEqual(['country', 'region', 'county', 'locality', 'neighborhood'])
    expect(lookup.levelsFor('YB')).toEqual(['country'])
    expect(lookup.levelsFor('ZZ')).toEqual([])
  })

  it('refuses a file that is not a boundary index of this schema', () => {
    expect(() => BoundaryLookup.open(join(dir, 'missing.sqlite'))).toThrow()
    const other = join(dir, 'old.sqlite')
    const db = new Database(other, { create: true })
    db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.run('INSERT INTO meta VALUES (\'schema\', ?)', [String(BOUNDARY_INDEX_SCHEMA + 1)])
    db.close()
    expect(() => BoundaryLookup.open(other)).toThrow(/schema/)
  })
})

describe('boundary staging and parameters', () => {
  it('stages land areas of the named countries, simplified per level, inside a box when given', () => {
    const sql = stageBoundariesSql('2026-11-18.0', ['FR', 'DE'], '/tmp/areas.parquet', [2, 48, 3, 49])
    expect(sql).toContain('s3://overturemaps-us-west-2/release/2026-11-18.0/theme=divisions/type=division_area/*')
    expect(sql).toContain('WHERE is_land')
    expect(sql).toContain('country IN (\'FR\', \'DE\')')
    expect(sql).toContain('bbox.xmax >= 2 AND bbox.ymax >= 48 AND bbox.xmin <= 3 AND bbox.ymin <= 49')
    expect(sql).toContain('WHEN \'locality\' THEN 0.0001')
    expect(stageBoundariesSql('2026-11-18.0', ['FR'], '/tmp/a.parquet')).not.toContain('bbox.')
    expect(() => stageBoundariesSql('latest', ['FR'], '/tmp/a.parquet')).toThrow(/release/)
    expect(() => stageBoundariesSql('2026-11-18.0', ['FR\'; DROP'], '/tmp/a.parquet')).toThrow(/ISO/)
  })

  it('gives ISO codes to countries, dependencies and regions only', () => {
    expect(isoCodeFor('country', 'FR', 'FR-IDF')).toBe('FR')
    expect(isoCodeFor('dependency', 'GL', 'GL-SM')).toBe('GL')
    expect(isoCodeFor('region', 'FR', 'FR-IDF')).toBe('FR-IDF')
    expect(isoCodeFor('locality', 'FR', 'FR-IDF')).toBeNull()
  })

  it('parses levels and include, refusing unknown names', () => {
    expect(parseLevels(undefined)).toBeUndefined()
    expect(parseLevels(' ')).toBeUndefined()
    expect([...parseLevels('Country, region')!]).toEqual(['country', 'region'])
    expect(() => parseLevels('country,state')).toThrow(/levels/)
    expect([...parseInclude('timezone,boundaries')]).toEqual(['timezone', 'boundaries'])
    expect(parseInclude(undefined).size).toBe(0)
    expect(() => parseInclude('weather')).toThrow(/include/)
  })

  it('round-trips chains with negative, large and repeated coordinates', () => {
    const ring: Array<[number, number]> = [[-179.999999, -0.2], [179.999999, -0.2], [179.999999, 0.2], [-179.999999, 0.2], [-179.999999, -0.2]]
    const bands = bandChains([ring])
    for (const [, chains] of bands) {
      const blob = encodeChains(chains)
      expect(crossesOddly(blob, microdegrees(0), microdegrees(0.1))).toBe(true)
      expect(crossesOddly(blob, microdegrees(0), microdegrees(0.3))).toBe(false)
    }
    expect(encodeChains([]).length).toBe(1)
  })
})

/**
 * Against Overture's boundaries, when an index has been built locally
 * (`buddy maps:boundaries --out <dir>`, then MAPS_BOUNDARY_INDEX=<dir>/boundaries.sqlite).
 */
const REAL_INDEX = process.env.MAPS_BOUNDARY_INDEX
describe.skipIf(!REAL_INDEX || !existsSync(REAL_INDEX))('real boundaries', () => {
  it('answers the country and first-level region of sampled points in launch countries', () => {
    const real = BoundaryLookup.open(REAL_INDEX!)
    const points: Array<[number, number, string, string | null]> = [
      [48.8606, 2.3376, 'FR', 'FR-IDF'], // Paris
      [52.52, 13.405, 'DE', 'DE-BE'], // Berlin
      [40.758, -73.9855, 'US', 'US-NY'], // Manhattan
      [40.7357, -74.1724, 'US', 'US-NJ'], // Newark, across the Hudson
      [43.6532, -79.3832, 'CA', 'CA-ON'], // Toronto
      [45.5019, -73.5674, 'CA', 'CA-QC'], // Montréal
      [19.4326, -99.1332, 'MX', 'MX-CMX'], // Mexico City
      [47.5596, 7.5886, 'CH', 'CH-BS'], // Basel
      [47.5947, 7.6106, 'DE', 'DE-BW'], // Weil am Rhein, across the border
      [50.8467, 4.3525, 'BE', 'BE-BRU'], // Brussels
      [41.3874, 2.1686, 'ES', 'ES-CT'], // Barcelona
      [45.4642, 9.19, 'IT', 'IT-25'], // Milan
      [52.3676, 4.9041, 'NL', 'NL-NH'], // Amsterdam
      [59.9139, 10.7522, 'NO', 'NO-03'], // Oslo
      [51.5074, -0.1278, 'GB', null], // London
      [64.1814, -51.6941, 'GL', 'GL-SM'], // Nuuk
    ]
    try {
      for (const [lat, lng, country, region] of points) {
        const found = real.lookup(lat, lng, { levels: new Set(['country', 'dependency', 'region']) })
        const top = found.find(b => b.level === 'country' || b.level === 'dependency')
        expect([lat, lng, top?.iso_code]).toEqual([lat, lng, country])
        if (region)
          expect([lat, lng, found.find(b => b.level === 'region')?.iso_code]).toEqual([lat, lng, region])
      }
      expect(real.lookup(40, -40)).toEqual([])
    }
    finally {
      real.close()
    }
  })
})
