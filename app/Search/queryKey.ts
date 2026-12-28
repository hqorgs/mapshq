/**
 * How `q` is normalized before it is cached or searched: trimmed, its
 * whitespace runs collapsed and lower-cased (#60). Every pipeline stage
 * already ignores case and spacing, so this only lets "Main St" and
 * "main  st" share a cache entry. A line break, as in a pasted address, ends
 * a part of it like a comma (#440).
 *
 * Pure and free of framework imports: the in-process result cache
 * (app/Search/ResultCache.ts) and the API edge Worker
 * (cloud/workers/api-edge.ts, #62) both use it, so the two caches agree on
 * which requests are the same.
 */

const WHITESPACE = /\s+/gu

/** A line's end with the comma that may be typed there as well. */
const LINE_END = /[\s,]*[\r\n][\s,]*/g

/** `q` as the caches and the pipeline see it: trimmed, single-spaced and lower case. */
export function normalizeQuery(typed: string): string {
  const q = typed.includes('\n') || typed.includes('\r') ? typed.trim().replace(LINE_END, ', ') : typed
  const len = q.length
  if (len === 0) return ''
  // Fast ASCII path: check if already trimmed, single-spaced, and lower-case.
  let isAscii = true
  let clean = true
  let prevSpace = true
  for (let i = 0; i < len; i++) {
    const c = q.charCodeAt(i)
    if (c >= 0x80) {
      isAscii = false
      break
    }
    if (c === 32) {
      if (prevSpace) clean = false
      prevSpace = true
    }
    else if (c >= 9 && c <= 13) {
      clean = false
      prevSpace = true
    }
    else {
      if (c >= 65 && c <= 90) clean = false
      prevSpace = false
    }
  }
  if (isAscii) {
    if (clean && !prevSpace) return q
    let out = ''
    let space = true
    let runStart = -1
    for (let i = 0; i < len; i++) {
      const c = q.charCodeAt(i)
      if (c === 32 || (c >= 9 && c <= 13)) {
        if (runStart !== -1) {
          out += q.slice(runStart, i)
          runStart = -1
        }
        if (!space) {
          out += ' '
          space = true
        }
      }
      else if (c >= 65 && c <= 90) {
        if (runStart !== -1) {
          out += q.slice(runStart, i)
          runStart = -1
        }
        out += String.fromCharCode(c + 32)
        space = false
      }
      else {
        if (runStart === -1) runStart = i
        space = false
      }
    }
    if (runStart !== -1) out += q.slice(runStart, len)
    return space && out.length > 0 ? out.slice(0, -1) : out
  }
  return q.trim().replace(WHITESPACE, ' ').toLowerCase()
}

/** A coordinate rounded to `step` (a power of ten), without float noise (`0.30000000000000004`). */
export function roundCoordinate(value: number, step: number): number {
  if (step === 0.01) {
    const n = Math.round(value / 0.01)
    return n === 0 ? 0 : n / 100
  }
  if (step === 0.001) {
    const n = Math.round(value / 0.001)
    return n === 0 ? 0 : n / 1000
  }
  const rounded = Number((Math.round(value / step) * step).toFixed(Math.round(-Math.log10(step))))
  // Never `-0`: it would print as "0" in one place and "-0" in another.
  return rounded === 0 ? 0 : rounded
}
