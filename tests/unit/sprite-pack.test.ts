import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { http } from '@stacksjs/testing'
import { buildSpriteBundle, readPngDimensions } from '../../app/Tiles/sprites'
import { buildBuiltinStyle, validateStyleDocument } from '../../app/Tiles/styles'

let prevDir = ''
let tempDir = ''

beforeAll(() => {
  prevDir = config.mapshq.styles.spritesDir
  tempDir = mkdtempSync(join(tmpdir(), 'mapshq-sprites-'))
  ;(config.mapshq.styles as { spritesDir: string }).spritesDir = tempDir
})

afterAll(() => {
  ;(config.mapshq.styles as { spritesDir: string }).spritesDir = prevDir
  if (tempDir) rmSync(tempDir, { recursive: true, force: true })
})

describe('sprite packing and hosting (#164)', () => {
  it('packs 1x and 2x PNG/JSON sheets with SDF variants and every index entry strictly within bounds', async () => {
    const iconsDir = join(import.meta.dir, '../../resources/map-icons')
    const built = buildSpriteBundle(iconsDir, tempDir, 'v1')
    expect(built.iconCount).toBeGreaterThanOrEqual(36) // 18 icons + 18 SDF variants
    expect(built.files).toEqual(['sprite.png', 'sprite.json', 'sprite@2x.png', 'sprite@2x.json'])

    for (const [pngName, jsonName, expectedRatio] of [
      ['sprite.png', 'sprite.json', 1],
      ['sprite@2x.png', 'sprite@2x.json', 2],
    ] as const) {
      const pngBytes = new Uint8Array(readFileSync(join(built.dir, pngName)))
      const dims = readPngDimensions(pngBytes)
      expect(dims.width).toBeGreaterThan(0)
      expect(dims.height).toBeGreaterThan(0)

      const index = JSON.parse(readFileSync(join(built.dir, jsonName), 'utf8')) as Record<string, { x: number, y: number, width: number, height: number, pixelRatio: number, sdf?: boolean }>
      const entries = Object.entries(index)
      expect(entries.length).toBe(built.iconCount)
      expect(index['marker-sdf']?.sdf).toBe(true)
      expect(index.marker?.sdf).toBeUndefined()

      for (const [id, entry] of entries) {
        expect(entry.pixelRatio, id).toBe(expectedRatio)
        expect(entry.x, id).toBeGreaterThanOrEqual(0)
        expect(entry.y, id).toBeGreaterThanOrEqual(0)
        expect(entry.x + entry.width, id).toBeLessThanOrEqual(dims.width)
        expect(entry.y + entry.height, id).toBeLessThanOrEqual(dims.height)
      }
    }

    // Serve over HTTP with immutable caching and CORS
    const jsonRes = await http.get('/v1/sprites/v1/sprite.json')
    expect(jsonRes.status).toBe(200)
    expect(jsonRes.headers.get('cache-control')).toContain('immutable')
    expect(jsonRes.headers.get('access-control-allow-origin')).toBe('*')
    const body = await jsonRes.json() as Record<string, unknown>
    expect(Object.keys(body)).toContain('cafe')
    expect(Object.keys(body)).toContain('cafe-sdf')

    const pngRes = await http.get('/v1/sprites/v1/sprite@2x.png')
    expect(pngRes.status).toBe(200)
    expect(pngRes.headers.get('content-type')).toBe('image/png')
    expect(pngRes.headers.get('cache-control')).toContain('immutable')
    const disk2x = new Uint8Array(readFileSync(join(built.dir, 'sprite@2x.png')))
    expect(Number(pngRes.headers.get('content-length'))).toBe(disk2x.byteLength)

    // Style-spec array form of `sprite` passes validation cleanly
    const style = buildBuiltinStyle('light').document
    expect(style.glyphs).toContain('/v1/fonts/{fontstack}/{range}.pbf')
    expect(style.sprite).toContain('/v1/sprites/v1/sprite')
    const arrayStyle = {
      ...style,
      sprite: [
        { id: 'default', url: 'https://api.mapshq.org/v1/sprites/v1/sprite' },
        { id: 'custom', url: 'https://cdn.example.test/sprites/custom' },
      ],
    }
    expect(validateStyleDocument(arrayStyle)).toEqual({ valid: true, errors: [] })
  })
})
