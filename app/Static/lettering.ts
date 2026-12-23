/**
 * Words as SVG paths (#165). A PNG has no fonts to fall back on, so static map
 * labels, marker letters and the credit are drawn from Inter's own outlines
 * (SIL Open Font License 1.1), read with ts-images.
 */
import type { Font, GlyphContour } from 'ts-images'
import { readFileSync } from 'node:fs'
import { loadFont } from 'ts-images'

export type FontFace = 'regular' | 'italic' | 'semibold'

const FILES: Record<FontFace, string> = {
  regular: '@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf',
  italic: '@expo-google-fonts/inter/400Regular_Italic/Inter_400Regular_Italic.ttf',
  semibold: '@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf',
}

const fonts = new Map<FontFace, Font>()

function fontOf(face: FontFace): Font {
  let font = fonts.get(face)
  if (!font) {
    font = loadFont(new Uint8Array(readFileSync(Bun.resolveSync(FILES[face], import.meta.dir))))
    fonts.set(face, font)
  }
  return font
}

const n = (value: number): string => String(Math.round(value * 100) / 100)

/** One TrueType contour, whose off-curve points are quadratic controls with implied points between them. */
function contourPath(contour: GlyphContour, x: number, y: number, scale: number): string {
  const count = contour.length
  if (count < 2)
    return ''
  const at = (i: number): GlyphContour[number] => contour[((i % count) + count) % count]!
  const px = (value: number): string => n(x + value * scale)
  const py = (value: number): string => n(y - value * scale)
  const first = contour.findIndex(point => point.onCurve)
  const start = first >= 0 ? at(first) : { x: (at(0).x + at(-1).x) / 2, y: (at(0).y + at(-1).y) / 2 }
  const from = first >= 0 ? first + 1 : 0
  // From an on-curve start, the last point visited is the start again.
  const steps = count
  let d = `M${px(start.x)} ${py(start.y)}`
  for (let i = 0; i < steps; i++) {
    const point = at(from + i)
    if (point.onCurve) {
      d += `L${px(point.x)} ${py(point.y)}`
      continue
    }
    const last = i === steps - 1
    const next = at(from + i + 1)
    const end = last ? start : next.onCurve ? next : { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }
    d += `Q${px(point.x)} ${py(point.y)} ${px(end.x)} ${py(end.y)}`
    if (!last && next.onCurve)
      i++
  }
  return `${d}Z`
}

export interface Lettering {
  d: string
  width: number
}

/**
 * `text` with its baseline at `y`, starting at `x`. Null when the font has no
 * glyph for one of its characters: a name in another script is left out
 * rather than drawn as boxes.
 */
export function lettering(text: string, x: number, y: number, size: number, face: FontFace = 'regular', letterSpacing = 0): Lettering | null {
  const font = fontOf(face)
  const scale = size / font.unitsPerEm
  let pen = x
  let d = ''
  for (const char of text.normalize('NFC')) {
    const glyph = font.glyphIdFor(char.codePointAt(0)!)
    if (glyph === 0)
      return null
    for (const contour of font.outline(glyph))
      d += contourPath(contour, pen, y, scale)
    pen += font.advanceWidth(glyph) * scale + letterSpacing * size
  }
  return { d, width: pen - x - (text ? letterSpacing * size : 0) }
}

/** Half the height of a capital: how far below its centre a line's baseline sits. */
export const CAP_CENTER = 0.364
