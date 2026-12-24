import type { CellEntry } from '../../app/Search/tier2/CellReader'
import type { StreetAddresses } from '../../app/Search/tier2/build'
import { Database } from 'bun:sqlite'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAddressStore, populateCells } from '../../app/Search/tier2/build'
import { cellProblem } from '../../app/Search/tier2/checkCells'
import {
  CELL_BLOB_VERSION,
  cellsForRadius,
  decodeCellBlob,
  encodeCellBlob,
  findNearestInCells,
  latLngToQuadkey,
  latLngToTile,
  QUADKEY_ZOOM,
  quadkeyFromString,
  quadkeyToString,
  quadkeyToTile,
  tileOriginE6,
  tileToQuadkey,
} from '../../app/Search/tier2/CellReader'
import { fromDegrees, Tier2FormatError } from '../../app/Search/tier2/codec'

const tmp = mkdtempSync(join(tmpdir(), 'mapshq-cell-reader-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

describe('quadkey math (#140)', () => {
  it('round-trips tile coordinates and quadkey integers and strings at zoom 16', () => {
    const samples = [
      { lat: 48.8566, lng: 2.3522 }, // Paris
      { lat: 40.7128, lng: -74.006 }, // New York
      { lat: 51.5074, lng: -0.1278 }, // London
      { lat: 64.1466, lng: -21.9426 }, // Reykjavik (high latitude)
      { lat: -33.8688, lng: 151.2093 }, // Sydney (southern hemisphere)
      { lat: 0, lng: 0 }, // Null Island
    ]
    for (const pt of samples) {
      const tile = latLngToTile(pt.lat, pt.lng, QUADKEY_ZOOM)
      const qk = tileToQuadkey(tile.x, tile.y, QUADKEY_ZOOM)
      expect(quadkeyToTile(qk, QUADKEY_ZOOM)).toEqual(tile)
      expect(latLngToQuadkey(pt.lat, pt.lng, QUADKEY_ZOOM)).toBe(qk)

      const str = quadkeyToString(qk, QUADKEY_ZOOM)
      expect(str.length).toBe(QUADKEY_ZOOM)
      expect(quadkeyFromString(str)).toBe(qk)
    }
  })

  it('rejects malformed quadkey strings', () => {
    expect(() => quadkeyFromString('')).toThrow(Tier2FormatError)
    expect(() => quadkeyFromString('4012')).toThrow(Tier2FormatError)
    expect(() => quadkeyFromString('0'.repeat(17))).toThrow(Tier2FormatError)
  })

  it('includes neighbouring cells when a point sits near a tile boundary', () => {
    // Pick the exact north-east edge of a zoom-16 tile in Paris.
    const baseTile = latLngToTile(48.8566, 2.3522)
    const sw = tileOriginE6(baseTile.x, baseTile.y)
    const eastTile = tileOriginE6(baseTile.x + 1, baseTile.y)
    const edgeLng = eastTile.lngE6 / 1e6 - 0.00001 // ~0.7 m west of the east boundary
    const edgeLat = sw.latE6 / 1e6 + 0.001

    const keys = cellsForRadius(edgeLat, edgeLng, 75)
    expect(keys).toContain(tileToQuadkey(baseTile.x, baseTile.y))
    expect(keys).toContain(tileToQuadkey(baseTile.x + 1, baseTile.y))
    expect(keys.length).toBeLessThanOrEqual(9)
  })

  it('wraps longitude cleanly across the ±180° antimeridian', () => {
    const keys = cellsForRadius(0, 179.9999, 100)
    const n = 2 ** QUADKEY_ZOOM
    const tiles = keys.map(k => quadkeyToTile(k))
    expect(tiles.some(t => t.x === n - 1)).toBe(true)
    expect(tiles.some(t => t.x === 0)).toBe(true)
  })
})

describe('cell blob codec (#140)', () => {
  it('round-trips sorted and unsorted entries with 63-bit street ids losslessly', () => {
    const lat = 48.8705
    const lng = 2.3168
    const qk = latLngToQuadkey(lat, lng)
    const entries: CellEntry[] = [
      { streetId: 9_000_000_000_000_000_100n, hnIndex: 4, latE6: fromDegrees(lat + 0.0001), lngE6: fromDegrees(lng + 0.0002) },
      { streetId: 123456789012345678n, hnIndex: 0, latE6: fromDegrees(lat), lngE6: fromDegrees(lng) },
      { streetId: 123456789012345678n, hnIndex: 2, latE6: fromDegrees(lat + 0.00005), lngE6: fromDegrees(lng + 0.00003) },
      { streetId: 9_000_000_000_000_000_100n, hnIndex: 1, latE6: fromDegrees(lat - 0.00004), lngE6: fromDegrees(lng - 0.00001) },
    ]
    const blob = encodeCellBlob(qk, entries)
    expect(blob[0]).toBe(CELL_BLOB_VERSION)
    const decoded = decodeCellBlob(qk, blob)
    expect(decoded.length).toBe(entries.length)
    // Entries are emitted sorted by (streetId, hnIndex).
    expect(decoded.map(e => [e.streetId, e.hnIndex])).toEqual([
      [123456789012345678n, 0],
      [123456789012345678n, 2],
      [9_000_000_000_000_000_100n, 1],
      [9_000_000_000_000_000_100n, 4],
    ])
    expect(decoded[0]!.latE6).toBe(fromDegrees(lat))
    expect(decoded[0]!.lngE6).toBe(fromDegrees(lng))
  })

  it('rejects unknown versions, truncated blobs and trailing bytes with Tier2FormatError', () => {
    const qk = latLngToQuadkey(48.87, 2.31)
    const blob = encodeCellBlob(qk, [{ streetId: 42n, hnIndex: 0, latE6: fromDegrees(48.87), lngE6: fromDegrees(2.31) }])

    const wrongVersion = blob.slice()
    wrongVersion[0] = CELL_BLOB_VERSION + 1
    expect(() => decodeCellBlob(qk, wrongVersion)).toThrow(Tier2FormatError)

    expect(() => decodeCellBlob(qk, blob.slice(0, blob.length - 1))).toThrow(Tier2FormatError)

    const trailing = new Uint8Array(blob.length + 1)
    trailing.set(blob)
    trailing[blob.length] = 0
    expect(() => decodeCellBlob(qk, trailing)).toThrow(Tier2FormatError)
  })
})

describe('cell-edge nearest search (#140)', () => {
  it('finds the nearest address even when it lives in the neighbouring cell across a tile border', () => {
    const base = latLngToTile(48.86, 2.34)
    const eastEdge = tileOriginE6(base.x + 1, base.y)
    const borderLng = eastEdge.lngE6 / 1e6
    const midLat = (eastEdge.latE6 / 1e6) + 0.001

    // Query sits 5 m west of the border (inside `base`); the closest address sits
    // 5 m east of the border (inside `base.x + 1`), while an address inside `base`
    // is 55 m west.
    const query = { lat: midLat, lng: borderLng - 0.00007 }
    const neighbourAddr = { lat: midLat, lng: borderLng + 0.00007 } // ~10 m away across tile edge
    const sameCellAddr = { lat: midLat, lng: borderLng - 0.00082 } // ~55 m away in same cell

    const qkWest = latLngToQuadkey(sameCellAddr.lat, sameCellAddr.lng)
    const qkEast = latLngToQuadkey(neighbourAddr.lat, neighbourAddr.lng)
    expect(qkWest).not.toBe(qkEast)

    const cells = new Map<number, Uint8Array>([
      [qkWest, encodeCellBlob(qkWest, [{ streetId: 100n, hnIndex: 0, latE6: fromDegrees(sameCellAddr.lat), lngE6: fromDegrees(sameCellAddr.lng) }])],
      [qkEast, encodeCellBlob(qkEast, [{ streetId: 200n, hnIndex: 3, latE6: fromDegrees(neighbourAddr.lat), lngE6: fromDegrees(neighbourAddr.lng) }])],
    ])

    const hits = findNearestInCells(qk => cells.get(qk) ?? null, query, 75, 5)
    expect(hits.length).toBe(2)
    expect(hits[0]!.streetId).toBe('200')
    expect(hits[0]!.hnIndex).toBe(3)
    expect(hits[0]!.distanceMeters).toBeLessThan(15)
    expect(hits[1]!.streetId).toBe('100')
    expect(hits[1]!.distanceMeters).toBeGreaterThan(40)
  })

  it('excludes points outside the radius and honours limit', () => {
    const pt = { lat: 48.87, lng: 2.31 }
    const qk = latLngToQuadkey(pt.lat, pt.lng)
    const blob = encodeCellBlob(qk, [
      { streetId: 1n, hnIndex: 0, latE6: fromDegrees(48.87), lngE6: fromDegrees(2.31) }, // 0 m
      { streetId: 2n, hnIndex: 0, latE6: fromDegrees(48.8703), lngE6: fromDegrees(2.31) }, // ~33 m
      { streetId: 3n, hnIndex: 0, latE6: fromDegrees(48.8712), lngE6: fromDegrees(2.31) }, // ~133 m
    ])
    const within75 = findNearestInCells(k => (k === qk ? blob : null), pt, 75, 5)
    expect(within75.map(h => h.streetId)).toEqual(['1', '2'])

    const limited = findNearestInCells(k => (k === qk ? blob : null), pt, 75, 1)
    expect(limited.map(h => h.streetId)).toEqual(['1'])
  })
})

describe('Tier 2 builder cell table & populateCells (#140)', () => {
  it('writes the cell table during buildAddressStore and rebuilds it cleanly via populateCells', async () => {
    const streets: StreetAddresses[] = [
      {
        // A real street id: past 2^53, so a JavaScript number cannot hold it (#240).
        id: 6871826377820123061n,
        addresses: [
          { houseNumber: '10', latE6: fromDegrees(48.8705), lngE6: fromDegrees(2.3168), postcode: '75008', source: 'ban', placement: 'rooftop', street: 'Rue du Faubourg Saint-Honoré' },
          { houseNumber: '12', latE6: fromDegrees(48.8706), lngE6: fromDegrees(2.3170), postcode: '75008', source: 'ban', placement: 'entrance', street: 'Rue du Faubourg Saint-Honoré' },
          // Range entries are excluded from the point cell table.
          { houseNumber: '100', latE6: fromDegrees(48.871), lngE6: fromDegrees(2.318), postcode: '75008', source: 'ban', placement: 'range', range: { end: 120, parity: 'even', endLatE6: fromDegrees(48.872), endLngE6: fromDegrees(2.319) } },
        ],
      },
    ]

    const built = await buildAddressStore(streets, { outDir: tmp, shard: 'fr', release: 'cell-test' })
    expect(built.manifest.cells).toBeGreaterThan(0)

    const db = new Database(built.path, { readonly: true })
    const qk = latLngToQuadkey(48.8705, 2.3168)
    const row = db.query('SELECT entries FROM cell WHERE quadkey = ?').get(qk) as { entries: Uint8Array } | null
    expect(row).not.toBeNull()
    const entries = decodeCellBlob(qk, row!.entries)
    expect(entries.length).toBe(2) // range entry excluded
    expect(entries.map(e => e.streetId)).toEqual([6871826377820123061n, 6871826377820123061n])
    expect(cellProblem(built.path)).toBeNull()
    db.close()

    // Now test building without cells and running populateCells standalone (BuildCellsJob path).
    const noCells = await buildAddressStore(streets, { outDir: tmp, shard: 'fr-nocells', release: 'cell-test', buildCells: false })
    expect(noCells.manifest.cells).toBe(0)
    expect(cellProblem(noCells.path)).toContain('1 of 1 sampled addresses are not found at their own coordinates')
    const rebuilt = await populateCells(noCells.path)
    expect(cellProblem(noCells.path)).toBeNull()
    expect(rebuilt.cells).toBe(built.manifest.cells)
    expect(rebuilt.points).toBe(2)
  })
})
