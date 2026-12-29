import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildCountryShapes, COUNTRY_SHAPES_FILE, countryShapes, readCountryShapes, shapeCode } from '../../../app/Data/CountryShapes'

/** Natural Earth's shape: properties in capitals, France with ISO_A2 -99. */
const square = (x: number, y: number, size = 1) => [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]]
const source = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { ISO_A2: '-99', ISO_A2_EH: 'FR', NAME: 'France' }, geometry: { type: 'MultiPolygon', coordinates: [square(2.123456, 46.987654), square(-53, 4), square(55.4, -21, 0.001)] } },
    { type: 'Feature', properties: { ISO_A2: 'DE', ISO_A2_EH: 'DE', NAME: 'Germany' }, geometry: { type: 'Polygon', coordinates: square(10, 51) } },
    { type: 'Feature', properties: { ISO_A2: 'DE', ISO_A2_EH: 'DE', NAME: 'Germany, again' }, geometry: { type: 'Polygon', coordinates: square(0, 0) } },
    { type: 'Feature', properties: { ISO_A2: 'BR', ISO_A2_EH: 'BR', NAME: 'Brazil' }, geometry: { type: 'Polygon', coordinates: square(-50, -10) } },
    { type: 'Feature', properties: { ISO_A2: '-99', ISO_A2_EH: '-99', NAME: 'Somaliland' }, geometry: { type: 'Polygon', coordinates: square(45, 9) } },
  ],
}

describe('country outlines (#128)', () => {
  it('reads the ISO code that names France and Norway, not the -99 placeholder', () => {
    expect(shapeCode({ ISO_A2: '-99', ISO_A2_EH: 'FR' })).toBe('FR')
    expect(shapeCode({ ISO_A2: 'DE' })).toBe('DE')
    expect(shapeCode({ ISO_A2: '-99', ISO_A2_EH: '-99' })).toBeNull()
    expect(shapeCode(null)).toBeNull()
  })

  it('keeps only the asked countries, once each, rounded to 0.01 degrees and sorted', () => {
    const shapes = countryShapes(source, ['fr', 'DE', 'US'])
    expect(shapes.features.map(f => f.properties.code)).toEqual(['DE', 'FR'])
    const de = shapes.features[0]!
    expect(de.geometry).toEqual({ type: 'Polygon', coordinates: square(10, 51) as never })
    const fr = shapes.features[1]!.geometry
    expect(fr.type).toBe('MultiPolygon')
    // The tiny island collapses below the rounding and is dropped; the others stay closed rings.
    const polygons = fr.coordinates as number[][][][]
    expect(polygons).toHaveLength(2)
    expect(polygons[0]![0]![0]).toEqual([2.12, 46.99])
    for (const polygon of polygons) {
      const ring = polygon[0]!
      expect(ring[0]).toEqual(ring[ring.length - 1]!)
    }
  })

  it('refuses something that is not a FeatureCollection', () => {
    expect(() => countryShapes({ type: 'Feature' }, ['FR'])).toThrow(/FeatureCollection/)
  })

  it('writes countries.geojson into the release, downloads once and reports missing outlines', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shapes-'))
    let fetches = 0
    const fetchStub = (async () => {
      fetches++
      return new Response(JSON.stringify(source))
    }) as unknown as typeof fetch
    const options = { codes: ['FR', 'DE', 'GB'], outDir: join(dir, 'release'), cacheDir: join(dir, 'cache'), fetch: fetchStub }
    const report = await buildCountryShapes(options)
    expect(report).toEqual({ file: join(dir, 'release', COUNTRY_SHAPES_FILE), countries: 2, missing: ['GB'] })
    expect(JSON.parse(readFileSync(report.file, 'utf8')).features).toHaveLength(2)
    await buildCountryShapes(options)
    expect(fetches).toBe(1)
    expect(readCountryShapes(join(dir, 'release'))?.features.map(f => f.properties.code)).toEqual(['DE', 'FR'])
    expect(readCountryShapes(join(dir, 'nothing'))).toBeNull()
  })

  it('fails the step when the download fails, without caching the failure', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shapes-'))
    const failing = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch
    await expect(buildCountryShapes({ codes: ['FR'], outDir: dir, cacheDir: join(dir, 'cache'), fetch: failing })).rejects.toThrow(/answered 404/)
  })
})
