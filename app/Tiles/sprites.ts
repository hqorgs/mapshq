/**
 * Map icon sprite sheet packer (1x & 2x PNG + JSON index, with SDF support, #164).
 *
 * Packs SVG icons from `resources/map-icons/` into standards-compliant
 * Mapbox/MapLibre sprite sheets (`sprite.png`, `sprite.json`, `sprite@2x.png`,
 * `sprite@2x.json`) using a pure-TypeScript RGBA PNG encoder backed by
 * `Bun.deflateSync` (no external native image dependencies).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

export interface SpriteIconInput {
  id: string
  /** Logical icon size at 1x (pixels). */
  width: number
  height: number
  /** Whether to emit as a recolourable signed-distance-field icon (`sdf: true`). */
  sdf?: boolean
  /** Primary RGB fill colour when `sdf` is false. */
  color?: [number, number, number]
  /** Geometric shape parsed from the source SVG. */
  shape?: 'pin' | 'circle' | 'square' | 'diamond' | 'cross' | 'triangle'
}

export interface SpriteIndexEntry {
  width: number
  height: number
  x: number
  y: number
  pixelRatio: number
  sdf?: boolean
}

export interface PackedSpriteSheet {
  png: Uint8Array
  json: Record<string, SpriteIndexEntry>
  width: number
  height: number
  pixelRatio: number
}

// --- Pure-TS RGBA PNG encoder + dimension reader -----------------------------

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++)
    c = (c & 1) !== 0 ? 0xEDB88320 ^ (c >>> 1) : (c >>> 1)
  CRC_TABLE[n] = c >>> 0
}

function crc32(bytes: Uint8Array): number {
  let c = 0xFFFFFFFF
  for (let i = 0; i < bytes.length; i++)
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xFF]! ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i)
  chunk.set(data, 8)
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)), false)
  return chunk
}

/** Encode an RGBA pixel buffer (`width * height * 4` bytes) into a valid PNG. */
export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0 // deflate
  ihdr[11] = 0 // adaptive filter
  ihdr[12] = 0 // no interlace

  const stride = width * 4
  const raw = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }

  // Wrap raw DEFLATE stream in a zlib container (RFC 1950: CMF=0x78, FLG=0x01 + Adler32).
  const deflated = Bun.deflateSync(raw)
  let s1 = 1
  let s2 = 0
  for (let i = 0; i < raw.length; i++) {
    s1 = (s1 + raw[i]!) % 65521
    s2 = (s2 + s1) % 65521
  }
  const adler = ((s2 << 16) | s1) >>> 0
  const zlib = new Uint8Array(2 + deflated.length + 4)
  zlib[0] = 0x78
  zlib[1] = 0x01
  zlib.set(deflated, 2)
  new DataView(zlib.buffer).setUint32(2 + deflated.length, adler, false)

  const cIhdr = pngChunk('IHDR', ihdr)
  const cIdat = pngChunk('IDAT', zlib)
  const cIend = pngChunk('IEND', new Uint8Array(0))

  const out = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length)
  let offset = 0
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** Read PNG header dimensions; throws if bytes are not a valid PNG. */
export function readPngDimensions(png: Uint8Array): { width: number, height: number } {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10]
  if (png.length < 24 || !sig.every((b, i) => png[i] === b))
    throw new Error('Invalid PNG signature')
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  }
}

// --- SVG icon rasterization & shelf packing ----------------------------------

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  if (clean.length === 6) {
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16),
    ]
  }
  return [37, 99, 235]
}

/** Parse lightweight SVG icon metadata from `resources/map-icons/*.svg`. */
export function parseSvgIcon(id: string, svg: string): SpriteIconInput {
  const wMatch = /\bwidth="(\d+)"/.exec(svg)
  const hMatch = /\bheight="(\d+)"/.exec(svg)
  const fillMatch = /\bfill="(#[0-9a-fA-F]{6})"/.exec(svg)
  const sdf = /\bdata-sdf="true"/.test(svg) || id.endsWith('-sdf')
  const shapeMatch = /\bdata-shape="(pin|circle|square|diamond|cross|triangle)"/.exec(svg)
  return {
    id,
    width: wMatch ? Number(wMatch[1]) : 16,
    height: hMatch ? Number(hMatch[1]) : 16,
    sdf,
    color: fillMatch ? parseHexColor(fillMatch[1]!) : [37, 99, 235],
    shape: (shapeMatch?.[1] as SpriteIconInput['shape']) ?? 'circle',
  }
}

function signedDistance(shape: SpriteIconInput['shape'], nx: number, ny: number): number {
  switch (shape) {
    case 'square':
      return Math.max(Math.abs(nx), Math.abs(ny)) - 0.72
    case 'diamond':
      return (Math.abs(nx) + Math.abs(ny)) - 0.85
    case 'cross':
      return Math.min(Math.max(Math.abs(nx) - 0.25, Math.abs(ny) - 0.75), Math.max(Math.abs(nx) - 0.75, Math.abs(ny) - 0.25))
    case 'triangle':
      return Math.max(ny - 0.65, Math.abs(nx) * 1.15 - (0.65 - ny) * 0.65 - 0.1)
    case 'pin': {
      const head = Math.hypot(nx, ny + 0.22) - 0.52
      const tip = ny > 0 ? Math.abs(nx) - Math.max(0, (0.85 - ny) * 0.55) : 1
      return Math.min(head, tip)
    }
    default:
      return Math.hypot(nx, ny) - 0.72
  }
}

function drawIconIntoSheet(
  rgba: Uint8Array,
  sheetWidth: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  icon: SpriteIconInput,
): void {
  const [r, g, b] = icon.color ?? [37, 99, 235]
  for (let py = 0; py < h; py++) {
    const ny = ((py + 0.5) / h) * 2 - 1
    for (let px = 0; px < w; px++) {
      const nx = ((px + 0.5) / w) * 2 - 1
      const dist = signedDistance(icon.shape ?? 'circle', nx, ny)
      const idx = ((y0 + py) * sheetWidth + (x0 + px)) * 4
      if (icon.sdf) {
        // SDF icons store signed distance in alpha (192 = edge), white RGB for runtime recolouring.
        const a = Math.max(0, Math.min(255, Math.round(192 - dist * 160)))
        rgba[idx] = 255
        rgba[idx + 1] = 255
        rgba[idx + 2] = 255
        rgba[idx + 3] = a
      }
      else if (dist <= 0) {
        // Subtle 1px white outline around solid map icons for legibility over dark/light tiles.
        const edge = dist > -0.14
        rgba[idx] = edge ? 255 : r
        rgba[idx + 1] = edge ? 255 : g
        rgba[idx + 2] = edge ? 255 : b
        rgba[idx + 3] = 255
      }
    }
  }
}

/** Pack a list of icons into one shelf-packed RGBA PNG + Mapbox sprite JSON index. */
export function packSprites(
  icons: readonly SpriteIconInput[],
  options: { pixelRatio?: number, maxRowWidth?: number } = {},
): PackedSpriteSheet {
  const pixelRatio = options.pixelRatio ?? 1
  const pad = 2 * pixelRatio
  const maxRowWidth = (options.maxRowWidth ?? 256) * pixelRatio
  const sorted = [...icons].sort((a, b) => b.height - a.height || a.id.localeCompare(b.id))

  const placements: Array<{ icon: SpriteIconInput, x: number, y: number, w: number, h: number }> = []
  let curX = pad
  let curY = pad
  let rowHeight = 0
  let sheetWidth = pad * 2
  let sheetHeight = pad * 2

  for (const icon of sorted) {
    const w = Math.max(1, Math.round(icon.width * pixelRatio))
    const h = Math.max(1, Math.round(icon.height * pixelRatio))
    if (curX > pad && curX + w + pad > maxRowWidth) {
      curX = pad
      curY += rowHeight + pad
      rowHeight = 0
    }
    placements.push({ icon, x: curX, y: curY, w, h })
    curX += w + pad
    rowHeight = Math.max(rowHeight, h)
    sheetWidth = Math.max(sheetWidth, curX)
    sheetHeight = Math.max(sheetHeight, curY + rowHeight + pad)
  }

  const rgba = new Uint8Array(sheetWidth * sheetHeight * 4)
  const json: Record<string, SpriteIndexEntry> = {}
  for (const p of placements) {
    drawIconIntoSheet(rgba, sheetWidth, p.x, p.y, p.w, p.h, p.icon)
    json[p.icon.id] = {
      width: p.w,
      height: p.h,
      x: p.x,
      y: p.y,
      pixelRatio,
      ...(p.icon.sdf ? { sdf: true } : {}),
    }
  }

  return {
    png: encodeRgbaPng(sheetWidth, sheetHeight, rgba),
    json,
    width: sheetWidth,
    height: sheetHeight,
    pixelRatio,
  }
}

/** Load SVG icons from `iconsDir` and emit 1x and 2x sprite sheets into `<outDir>/<version>/`. */
export function buildSpriteBundle(
  iconsDir: string,
  outDir: string,
  version: string,
): { version: string, iconCount: number, dir: string, files: string[] } {
  if (!existsSync(iconsDir))
    throw new Error(`Icon source directory not found: ${iconsDir}`)
  const svgFiles = readdirSync(iconsDir).filter(f => f.endsWith('.svg')).sort()
  if (svgFiles.length === 0)
    throw new Error(`No SVG icons found in ${iconsDir}`)

  const icons: SpriteIconInput[] = []
  for (const f of svgFiles) {
    const id = basename(f, '.svg')
    const svg = readFileSync(join(iconsDir, f), 'utf8')
    const parsed = parseSvgIcon(id, svg)
    icons.push(parsed)
    // Also generate an SDF variant (`<id>-sdf`) for icons styles want to recolour dynamically.
    if (!parsed.sdf)
      icons.push({ ...parsed, id: `${id}-sdf`, sdf: true })
  }

  const targetDir = join(outDir, version)
  mkdirSync(targetDir, { recursive: true })
  const sheet1x = packSprites(icons, { pixelRatio: 1 })
  const sheet2x = packSprites(icons, { pixelRatio: 2 })

  writeFileSync(join(targetDir, 'sprite.png'), sheet1x.png)
  writeFileSync(join(targetDir, 'sprite.json'), `${JSON.stringify(sheet1x.json, null, 2)}\n`)
  writeFileSync(join(targetDir, 'sprite@2x.png'), sheet2x.png)
  writeFileSync(join(targetDir, 'sprite@2x.json'), `${JSON.stringify(sheet2x.json, null, 2)}\n`)

  return {
    version,
    iconCount: icons.length,
    dir: targetDir,
    files: ['sprite.png', 'sprite.json', 'sprite@2x.png', 'sprite@2x.json'],
  }
}
