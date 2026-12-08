import { describe, expect, it } from 'bun:test'
import {
  bboxesIntersect,
  simplifyGeometryForZoom,
  simplifyLine,
  tileBounds,
} from '../../../app/Support/Geo/geojson'

describe('Tileset spatial culling & zoom-dependent Douglas-Peucker simplification (#182)', () => {
  it('computes accurate WGS84 tileBounds and checks bbox intersection', () => {
    const world = tileBounds(0, 0, 0)
    expect(world[0]).toBeCloseTo(-180, 4)
    expect(world[2]).toBeCloseTo(180, 4)
    expect(world[1]).toBeLessThan(-80)
    expect(world[3]).toBeGreaterThan(80)

    // Zoom 1: tile (1, 1, 0) is NE quadrant (0..180 lng, 0..85 lat) — contains Berlin, not Buenos Aires
    const ne = tileBounds(1, 1, 0)
    const berlin: [number, number, number, number] = [13.3, 52.4, 13.5, 52.6]
    const buenosAires: [number, number, number, number] = [-58.5, -34.7, -58.3, -34.5]
    expect(bboxesIntersect(berlin, ne)).toBe(true)
    expect(bboxesIntersect(buenosAires, ne)).toBe(false)
  })

  it('simplifies collinear and noisy polylines while preserving significant bends', () => {
    const line: Array<[number, number]> = []
    for (let i = 0; i <= 100; i++) {
      // Straight segment from (0,0) to (10,0) with tiny 0.001 jitter and one large bend at i=50
      const y = i === 50 ? 2.0 : Math.sin(i) * 0.001
      line.push([i * 0.1, y])
    }
    const simplified = simplifyLine(line, 0.05)
    expect(simplified.length).toBeLessThan(10)
    expect(simplified[0]).toEqual([0, 0])
    expect(simplified[simplified.length - 1]![0]).toBeCloseTo(10, 5)
    expect(simplified.some(p => Math.abs(p[1] - 2.0) < 0.01)).toBe(true)
  })

  it('simplifies dense geometries more aggressively at low zoom while keeping polygons closed', () => {
    const denseRing: Array<[number, number]> = []
    const steps = 200
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2
      denseRing.push([13.4 + Math.cos(a) * 0.05, 52.5 + Math.sin(a) * 0.05])
    }
    denseRing.push(denseRing[0]!)

    const lowZ = simplifyGeometryForZoom({ type: 'Polygon', coordinates: [denseRing] }, 2)
    const highZ = simplifyGeometryForZoom({ type: 'Polygon', coordinates: [denseRing] }, 14)

    expect(lowZ.type).toBe('Polygon')
    expect(highZ.type).toBe('Polygon')
    if (lowZ.type === 'Polygon' && highZ.type === 'Polygon') {
      const lowRing = lowZ.coordinates[0]!
      const highRing = highZ.coordinates[0]!
      expect(lowRing.length).toBeLessThan(highRing.length)
      expect(lowRing.length).toBeGreaterThanOrEqual(4)
      expect(lowRing[0]).toEqual(lowRing[lowRing.length - 1])
    }
  })
})
