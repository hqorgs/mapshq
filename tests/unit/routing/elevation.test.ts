import type { DecodedDemTile, DemTileProvider } from '../../../app/Support/Routing/elevation'
import { describe, expect, it } from 'bun:test'
import { buildElevationProfile, encodeTerrariumRgb, getElevations, latLngToFractionalTile } from '../../../app/Support/Routing/elevation'

function makeSlopedTile(size: number, heightFn: (u: number, v: number) => number): DecodedDemTile {
  const rgba = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1)
      const v = y / (size - 1)
      const [r, g, b] = encodeTerrariumRgb(heightFn(u, v))
      const off = (y * size + x) * 4
      rgba[off] = r
      rgba[off + 1] = g
      rgba[off + 2] = b
      rgba[off + 3] = 255
    }
  }
  return { size, rgba, encoding: 'terrarium' }
}

describe('elevation DEM sampling and profile builder (#178)', () => {
  it('decodes Terrarium tiles with bilinear interpolation, returns null outside coverage, and computes profile ascent/descent', async () => {
    const zoom = 10
    const summit = { lat: 45.8326, lng: 6.8652 } // Mont Blanc ~4808 m
    const { x: fx, y: fy } = latLngToFractionalTile(summit.lat, summit.lng, zoom)
    const tx = Math.floor(fx)
    const ty = Math.floor(fy)

    // Linear ramp tile: elevation = 1000 + 4000 * u (exact under bilinear interpolation!)
    const tile = makeSlopedTile(64, u => 1000 + 4000 * u)
    const provider: DemTileProvider = {
      async getTile(z, x, y) {
        return z === zoom && x === tx && y === ty ? tile : null
      },
    }

    const expectedAtSummit = 1000 + 4000 * (fx - tx)
    const [hSummit, hOcean] = await getElevations(
      [summit, { lat: -50.0, lng: -150.0 }],
      { zoom, provider },
    )
    expect(hSummit).not.toBeNull()
    expect(Math.abs(hSummit! - expectedAtSummit)).toBeLessThan(0.5)
    expect(hOcean).toBeNull()

    // Profile climbing east across the same tile then descending back west
    const west = { lat: summit.lat, lng: summit.lng - 0.05 }
    const east = { lat: summit.lat, lng: summit.lng + 0.05 }
    const profile = await buildElevationProfile([west, east, west], 9, { zoom, provider })
    expect(profile.points.length).toBe(9)
    // Even spacing
    const step = profile.totalDistance / 8
    expect(Math.abs(profile.points[4]!.distance - step * 4)).toBeLessThan(1.0)
    expect(profile.ascent).toBeGreaterThan(100)
    expect(Math.abs(profile.ascent - profile.descent)).toBeLessThan(2.0)
  })
})
