/**
 * Scraper traffic for tests and drills (#67): the query sequences a harvest
 * through typeahead would send. `buddy maps:simulate-scraper` replays them
 * against an instance; tests feed them to the detector directly.
 */

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'

/** `aaa`, `aab`, … : every three-letter prefix in order, from `start`. */
export function prefixSweep(count: number, start = 'aaa'): string[] {
  let n = [...start].reduce((value, char) => value * 26 + LETTERS.indexOf(char), 0)
  const out: string[] = []
  for (let i = 0; i < count; i++, n++) {
    let rest = n % 26 ** 3
    let text = ''
    for (let k = 0; k < 3; k++) {
      text = LETTERS[rest % 26]! + text
      rest = Math.floor(rest / 26)
    }
    out.push(text)
  }
  return out
}

/** `1 rue de rivoli`, `2 rue de rivoli`, … : every number on one street (or every other, `step` 2). */
export function houseNumberWalk(street: string, count: number, options: { from?: number, step?: number, numberFirst?: boolean } = {}): string[] {
  const { from = 1, step = 1, numberFirst = true } = options
  return Array.from({ length: count }, (_, i) => numberFirst ? `${from + i * step} ${street}` : `${street} ${from + i * step}`)
}

/** A grid of proximity points across a box, row by row: dragging the bias across a map. */
export function proximitySweep(count: number, box: { west: number, south: number, east: number, north: number }): Array<{ lat: number, lng: number }> {
  const side = Math.max(1, Math.ceil(Math.sqrt(count)))
  const out: Array<{ lat: number, lng: number }> = []
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / side)
    const col = i % side
    out.push({ lat: box.south + (box.north - box.south) * (row + 0.5) / side, lng: box.west + (box.east - box.west) * (col + 0.5) / side })
  }
  return out
}
