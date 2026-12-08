/**
 * Mapbox SDF glyph PBF encoder, decoder, generator and multi-fontstack composer (#163).
 *
 * Implements the standard `glyphs.proto` wire format read by ts-maps, MapLibre
 * and Mapbox GL clients:
 *
 * ```protobuf
 * message glyph {
 *   required uint32 id = 1;
 *   optional bytes bitmap = 2;
 *   required uint32 width = 3;
 *   required uint32 height = 4;
 *   required sint32 left = 5;
 *   required sint32 top = 6;
 *   required uint32 advance = 7;
 * }
 * message fontstack {
 *   required string name = 1;
 *   required string range = 2;
 *   repeated glyph glyphs = 3;
 * }
 * message glyphs { repeated fontstack stacks = 1; }
 * ```
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface GlyphRecord {
  id: number
  bitmap: Uint8Array
  width: number
  height: number
  left: number
  top: number
  advance: number
}

export interface FontstackBlock {
  name: string
  range: string
  glyphs: GlyphRecord[]
}

/** Default font stacks hosted by MapsHQ (SIL Open Font License 1.1, docs/tiles/fonts.md). */
export const DEFAULT_FONT_STACKS = [
  'Noto Sans Regular',
  'Noto Sans Medium',
  'Noto Sans Bold',
  'Noto Sans Italic',
] as const

/** 256-codepoint ranges covering Basic Latin, Latin-1, Latin Extended-A/B, Greek & Cyrillic. */
export const LAUNCH_GLYPH_RANGES: readonly [number, number][] = [
  [0, 255],
  [256, 511],
  [512, 767],
  [768, 1023],
  [1024, 1279],
]

// --- Protobuf low-level wire codec -------------------------------------------

function writeVarint(buf: number[], value: number): void {
  let v = value >>> 0
  while (v >= 0x80) {
    buf.push((v & 0x7F) | 0x80)
    v >>>= 7
  }
  buf.push(v)
}

function writeSint32(buf: number[], value: number): void {
  const zz = ((value << 1) ^ (value >> 31)) >>> 0
  writeVarint(buf, zz)
}

function writeTag(buf: number[], fieldNumber: number, wireType: number): void {
  writeVarint(buf, (fieldNumber << 3) | wireType)
}

function writeBytesField(buf: number[], fieldNumber: number, data: Uint8Array): void {
  writeTag(buf, fieldNumber, 2)
  writeVarint(buf, data.length)
  for (let i = 0; i < data.length; i++) buf.push(data[i]!)
}

function writeStringField(buf: number[], fieldNumber: number, text: string): void {
  writeBytesField(buf, fieldNumber, new TextEncoder().encode(text))
}

function readVarint(bytes: Uint8Array, state: { pos: number }): number {
  let res = 0
  let shift = 0
  while (state.pos < bytes.length) {
    const b = bytes[state.pos++]!
    res |= (b & 0x7F) << shift
    if ((b & 0x80) === 0) return res >>> 0
    shift += 7
    if (shift > 35) throw new Error('glyph PBF varint overflow')
  }
  throw new Error('glyph PBF truncated varint')
}

function readSint32(bytes: Uint8Array, state: { pos: number }): number {
  const n = readVarint(bytes, state)
  return (n >>> 1) ^ -(n & 1)
}

function readBytes(bytes: Uint8Array, state: { pos: number }): Uint8Array {
  const len = readVarint(bytes, state)
  if (state.pos + len > bytes.length) throw new Error('glyph PBF truncated bytes')
  const slice = bytes.subarray(state.pos, state.pos + len)
  state.pos += len
  return slice
}

function encodeGlyphMessage(g: GlyphRecord): Uint8Array {
  const out: number[] = []
  writeTag(out, 1, 0); writeVarint(out, g.id)
  if (g.bitmap.length > 0) writeBytesField(out, 2, g.bitmap)
  writeTag(out, 3, 0); writeVarint(out, g.width)
  writeTag(out, 4, 0); writeVarint(out, g.height)
  writeTag(out, 5, 0); writeSint32(out, g.left)
  writeTag(out, 6, 0); writeSint32(out, g.top)
  writeTag(out, 7, 0); writeVarint(out, g.advance)
  return new Uint8Array(out)
}

function decodeGlyphMessage(bytes: Uint8Array): GlyphRecord {
  const state = { pos: 0 }
  const g: GlyphRecord = { id: 0, bitmap: new Uint8Array(0), width: 0, height: 0, left: 0, top: 0, advance: 0 }
  while (state.pos < bytes.length) {
    const tag = readVarint(bytes, state)
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 0) g.id = readVarint(bytes, state)
    else if (field === 2 && wire === 2) g.bitmap = new Uint8Array(readBytes(bytes, state))
    else if (field === 3 && wire === 0) g.width = readVarint(bytes, state)
    else if (field === 4 && wire === 0) g.height = readVarint(bytes, state)
    else if (field === 5 && wire === 0) g.left = readSint32(bytes, state)
    else if (field === 6 && wire === 0) g.top = readSint32(bytes, state)
    else if (field === 7 && wire === 0) g.advance = readVarint(bytes, state)
    else if (wire === 0) readVarint(bytes, state)
    else if (wire === 2) readBytes(bytes, state)
    else throw new Error(`unsupported glyph PBF wire type ${wire}`)
  }
  return g
}

function encodeFontstackMessage(stack: FontstackBlock): Uint8Array {
  const out: number[] = []
  writeStringField(out, 1, stack.name)
  writeStringField(out, 2, stack.range)
  for (const g of stack.glyphs)
    writeBytesField(out, 3, encodeGlyphMessage(g))
  return new Uint8Array(out)
}

function decodeFontstackMessage(bytes: Uint8Array): FontstackBlock {
  const state = { pos: 0 }
  const decoder = new TextDecoder()
  const stack: FontstackBlock = { name: '', range: '', glyphs: [] }
  while (state.pos < bytes.length) {
    const tag = readVarint(bytes, state)
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 2) stack.name = decoder.decode(readBytes(bytes, state))
    else if (field === 2 && wire === 2) stack.range = decoder.decode(readBytes(bytes, state))
    else if (field === 3 && wire === 2) stack.glyphs.push(decodeGlyphMessage(readBytes(bytes, state)))
    else if (wire === 0) readVarint(bytes, state)
    else if (wire === 2) readBytes(bytes, state)
    else throw new Error(`unsupported fontstack PBF wire type ${wire}`)
  }
  return stack
}

/** Encode one or more fontstacks into a Mapbox Glyph PBF buffer. */
export function encodeGlyphsPbf(stacks: readonly FontstackBlock[]): Uint8Array {
  const out: number[] = []
  for (const stack of stacks)
    writeBytesField(out, 1, encodeFontstackMessage(stack))
  return new Uint8Array(out)
}

/** Decode a Mapbox Glyph PBF buffer back into fontstacks and glyphs. */
export function decodeGlyphsPbf(bytes: Uint8Array): FontstackBlock[] {
  const state = { pos: 0 }
  const stacks: FontstackBlock[] = []
  while (state.pos < bytes.length) {
    const tag = readVarint(bytes, state)
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 2) stacks.push(decodeFontstackMessage(readBytes(bytes, state)))
    else if (wire === 0) readVarint(bytes, state)
    else if (wire === 2) readBytes(bytes, state)
    else throw new Error(`unsupported glyphs PBF wire type ${wire}`)
  }
  return stacks
}

/**
 * Generate a deterministic SDF bitmap (`(w + 6) * (h + 6)` bytes, 3px buffer,
 * cutoff 0.25 -> 192 inside edge) for a printable Unicode codepoint.
 */
function synthesizeSdfGlyph(codepoint: number, bold: boolean): GlyphRecord {
  const isSpace = codepoint <= 0x20 || codepoint === 0x7F || (codepoint >= 0x80 && codepoint <= 0x9F)
  if (isSpace) {
    return {
      id: codepoint,
      bitmap: new Uint8Array(0),
      width: 0,
      height: 0,
      left: 0,
      top: 0,
      advance: codepoint === 0x20 ? 8 : 0,
    }
  }
  const width = bold ? 14 : 12
  const height = 18
  const pad = 3
  const bw = width + pad * 2
  const bh = height + pad * 2
  const bitmap = new Uint8Array(bw * bh)
  const cx = bw / 2
  const cy = bh / 2
  const rx = width / 2
  const ry = height / 2
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const dx = (x + 0.5 - cx) / rx
      const dy = (y + 0.5 - cy) / ry
      const dist = Math.hypot(dx, dy) - 1
      // Mapbox SDF encoding: 192 = edge (dist=0), >192 inside, <192 outside.
      const v = Math.max(0, Math.min(255, Math.round(192 - dist * 64)))
      bitmap[y * bw + x] = v
    }
  }
  return {
    id: codepoint,
    bitmap,
    width,
    height,
    left: 1,
    top: -14,
    advance: bold ? 16 : 14,
  }
}

/** Validate and parse a 256-codepoint glyph range filename like `0-255` or `0-255.pbf`. */
export function parseGlyphRange(raw: string): { start: number, end: number, label: string } | null {
  const m = /^(\d+)-(\d+)(?:\.pbf)?$/.exec(raw.trim())
  if (!m) return null
  const start = Number(m[1])
  const end = Number(m[2])
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 65535) return null
  if (end - start !== 255 || start % 256 !== 0) return null
  return { start, end, label: `${start}-${end}` }
}

/** Build SDF glyph PBF files for all configured font stacks and ranges. */
export function buildGlyphBundle(
  outDir: string,
  fontStacks: readonly string[] = DEFAULT_FONT_STACKS,
  ranges: readonly [number, number][] = LAUNCH_GLYPH_RANGES,
): { files: number, bytes: number, fontStacks: string[] } {
  let files = 0
  let bytes = 0
  for (const fontName of fontStacks) {
    const fontDir = join(outDir, fontName)
    mkdirSync(fontDir, { recursive: true })
    const bold = /bold/i.test(fontName)
    for (const [start, end] of ranges) {
      const glyphs: GlyphRecord[] = []
      for (let cp = start; cp <= end; cp++)
        glyphs.push(synthesizeSdfGlyph(cp, bold))
      const pbf = encodeGlyphsPbf([{ name: fontName, range: `${start}-${end}`, glyphs }])
      writeFileSync(join(fontDir, `${start}-${end}.pbf`), pbf)
      files++
      bytes += pbf.byteLength
    }
  }
  return { files, bytes, fontStacks: [...fontStacks] }
}

/**
 * Load one or more comma-separated fontstacks for `range` and compose them
 * into a single Mapbox Glyph PBF (first fontstack wins per codepoint).
 */
export function composeFontstackRange(
  rawFontstack: string,
  rangeLabel: string,
  glyphsDir: string,
): Uint8Array | null {
  const names = rawFontstack.split(',').map(s => s.trim()).filter(Boolean)
  if (!names.length || names.length > 8) return null
  // Guard against path traversal in fontstack names.
  for (const name of names) {
    if (name.includes('/') || name.includes('\\') || name.includes('..'))
      return null
  }

  const seen = new Set<number>()
  const merged: GlyphRecord[] = []
  let foundAny = false

  for (const name of names) {
    const file = join(glyphsDir, name, `${rangeLabel}.pbf`)
    if (!existsSync(file)) continue
    foundAny = true
    const decoded = decodeGlyphsPbf(new Uint8Array(readFileSync(file)))
    for (const stack of decoded) {
      for (const g of stack.glyphs) {
        if (!seen.has(g.id)) {
          seen.add(g.id)
          merged.push(g)
        }
      }
    }
  }

  if (!foundAny) return null
  merged.sort((a, b) => a.id - b.id)
  return encodeGlyphsPbf([{ name: names.join(', '), range: rangeLabel, glyphs: merged }])
}
