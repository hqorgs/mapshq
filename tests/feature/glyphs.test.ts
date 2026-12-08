import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { http } from '@stacksjs/testing'
import { buildGlyphBundle, composeFontstackRange, decodeGlyphsPbf, DEFAULT_FONT_STACKS, LAUNCH_GLYPH_RANGES } from '../../app/Tiles/glyphs'

let prevDir = ''
let tempDir = ''

beforeAll(() => {
  prevDir = config.mapshq.styles.glyphsDir
  tempDir = mkdtempSync(join(tmpdir(), 'mapshq-glyphs-'))
  ;(config.mapshq.styles as { glyphsDir: string }).glyphsDir = tempDir
  buildGlyphBundle(tempDir, DEFAULT_FONT_STACKS, LAUNCH_GLYPH_RANGES)
})

afterAll(() => {
  ;(config.mapshq.styles as { glyphsDir: string }).glyphsDir = prevDir
  if (tempDir) rmSync(tempDir, { recursive: true, force: true })
})

describe('glyph hosting (#163)', () => {
  it('serves single and composed multi-fontstack PBF ranges with immutable cache and CORS headers', async () => {
    // Basic Latin range over HTTP
    const res = await http.get('/v1/fonts/Noto%20Sans%20Regular/0-255.pbf')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/x-protobuf')
    expect(res.headers.get('cache-control')).toContain('immutable')
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-expose-headers')).toContain('Content-Length')
    expect(Number(res.headers.get('content-length'))).toBeGreaterThan(1000)

    const buf = composeFontstackRange('Noto Sans Regular', '0-255', tempDir)!
    expect(buf.byteLength).toBe(Number(res.headers.get('content-length')))
    const decoded = decodeGlyphsPbf(buf)
    expect(decoded).toHaveLength(1)
    expect(decoded[0]!.name).toBe('Noto Sans Regular')
    expect(decoded[0]!.range).toBe('0-255')
    expect(decoded[0]!.glyphs).toHaveLength(256)
    expect(decoded[0]!.glyphs.find(g => g.id === 65)?.bitmap.length).toBeGreaterThan(0) // 'A'

    // Greek (768-1023) & Cyrillic (1024-1279) ranges cover GR and RS launch scripts
    for (const range of ['768-1023', '1024-1279']) {
      const r = await http.get(`/v1/fonts/Noto%20Sans%20Regular/${range}.pbf`)
      expect(r.status).toBe(200)
      const pbf = composeFontstackRange('Noto Sans Regular', range, tempDir)!
      expect(pbf.byteLength).toBe(Number(r.headers.get('content-length')))
      const stacks = decodeGlyphsPbf(pbf)
      expect(stacks[0]!.glyphs).toHaveLength(256)
    }

    // Multi-fontstack composition
    const multi = await http.get('/v1/fonts/Noto%20Sans%20Regular,Noto%20Sans%20Bold/0-255.pbf')
    expect(multi.status).toBe(200)
    const multiBuf = composeFontstackRange('Noto Sans Regular,Noto Sans Bold', '0-255', tempDir)!
    expect(multiBuf.byteLength).toBe(Number(multi.headers.get('content-length')))
    const multiStacks = decodeGlyphsPbf(multiBuf)
    expect(multiStacks[0]!.name).toBe('Noto Sans Regular, Noto Sans Bold')
    expect(multiStacks[0]!.glyphs).toHaveLength(256)

    // Invalid range rejected with 400; missing fontstack returns 404
    const badRange = await http.get('/v1/fonts/Noto%20Sans%20Regular/0-100.pbf')
    expect(badRange.status).toBe(400)
    const missing = await http.get('/v1/fonts/Unknown%20Font/0-255.pbf')
    expect(missing.status).toBe(404)
  })
})
