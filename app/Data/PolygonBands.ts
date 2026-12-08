/**
 * Point-in-polygon indexes stored as horizontal bands (the timezone index,
 * #154, and the boundary index, #155).
 *
 * Coordinates are integer microdegrees. A polygon's rings are cut into bands
 * of `BAND_MICRODEGREES` latitude; within a band they are stored as chains of
 * consecutive vertices. A point is inside when a ray from it eastwards
 * crosses the rings an odd number of times, and every edge such a ray can
 * cross lies in the point's band, so a lookup reads one band of each
 * candidate polygon and never a whole coastline.
 */

export type Position = [number, number]
export type Ring = Position[]

/** Band height, in microdegrees: 0.25°. */
export const BAND_MICRODEGREES = 250_000

/** Degrees to integer microdegrees. */
export function microdegrees(degrees: number): number {
  return Math.round(degrees * 1e6)
}

/** The band a latitude in microdegrees falls in. */
export function bandOf(y: number): number {
  return Math.floor(y / BAND_MICRODEGREES)
}

/** The bounding box of a ring, in microdegrees: `[minX, minY, maxX, maxY]`. */
export function ringBox(ring: readonly Position[]): [number, number, number, number] {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of ring) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return [microdegrees(minX), microdegrees(minY), microdegrees(maxX), microdegrees(maxY)]
}

/**
 * The polygon's rings as chains per band: a chain is a run of consecutive
 * vertices whose edges all touch the band, so a ring that passes through a
 * band once is one chain there, however many vertices it has.
 */
export function bandChains(rings: readonly Ring[]): Map<number, number[][]> {
  const bands = new Map<number, { chains: number[][], last: number }>()
  let edge = 0
  for (const ring of rings) {
    const points = ring.map(([x, y]) => [microdegrees(x), microdegrees(y)] as const)
    // A ring closes on its first vertex; drop a repeated closing vertex either way.
    if (points.length > 1 && points[0]![0] === points.at(-1)![0] && points[0]![1] === points.at(-1)![1])
      points.pop()
    if (points.length < 3)
      continue
    edge += 2 // no chain continues from one ring into the next
    for (let i = 0; i < points.length; i++, edge++) {
      const [x1, y1] = points[i]!
      const [x2, y2] = points[(i + 1) % points.length]!
      for (let band = bandOf(Math.min(y1, y2)); band <= bandOf(Math.max(y1, y2)); band++) {
        let entry = bands.get(band)
        if (!entry) {
          entry = { chains: [], last: -2 }
          bands.set(band, entry)
        }
        if (entry.last === edge - 1)
          entry.chains.at(-1)!.push(x2, y2)
        else
          entry.chains.push([x1, y1, x2, y2])
        entry.last = edge
      }
    }
  }
  return new Map([...bands].map(([band, { chains }]) => [band, chains]))
}

/**
 * A band's chains as stored: unsigned LEB128 varints, `chains`, then per
 * chain its vertex count, the first vertex, and each further vertex as the
 * zigzag-encoded difference from the one before. Neighbouring vertices are
 * close, so most coordinates take one or two bytes instead of four.
 */
export function encodeChains(chains: readonly number[][]): Uint8Array {
  const out: number[] = []
  const varint = (value: number): void => {
    while (value >= 0x80) {
      out.push((value & 0x7F) | 0x80)
      value = Math.floor(value / 128)
    }
    out.push(value)
  }
  const zigzag = (value: number): number => value >= 0 ? value * 2 : -value * 2 - 1
  varint(chains.length)
  for (const chain of chains) {
    varint(chain.length / 2)
    let px = 0
    let py = 0
    for (let k = 0; k < chain.length; k += 2) {
      varint(zigzag(chain[k]! - px))
      varint(zigzag(chain[k + 1]! - py))
      px = chain[k]!
      py = chain[k + 1]!
    }
  }
  return Uint8Array.from(out)
}

/** Even-odd test of `(x, y)` against one band's chains (`encodeChains`). */
export function crossesOddly(blob: Uint8Array, x: number, y: number): boolean {
  let at = 0
  const next = (): number => {
    let value = 0
    let scale = 1
    let byte: number
    do {
      byte = blob[at++]!
      value += (byte & 0x7F) * scale
      scale *= 128
    } while (byte & 0x80)
    return value
  }
  const delta = (): number => {
    const value = next()
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2
  }
  let inside = false
  const chains = next()
  for (let chain = 0; chain < chains; chain++) {
    const n = next()
    let x1 = delta()
    let y1 = delta()
    for (let k = 1; k < n; k++) {
      const x2 = x1 + delta()
      const y2 = y1 + delta()
      if ((y1 > y) !== (y2 > y) && x < x1 + (y - y1) * (x2 - x1) / (y2 - y1))
        inside = !inside
      x1 = x2
      y1 = y2
    }
  }
  return inside
}
