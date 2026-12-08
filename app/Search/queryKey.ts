/**
 * How `q` is normalized before it is cached or searched: trimmed, its
 * whitespace runs collapsed and lower-cased (#60). Every pipeline stage
 * already ignores case and spacing, so this only lets "Main St" and
 * "main  st" share a cache entry.
 *
 * Pure and free of framework imports: the in-process result cache
 * (app/Search/ResultCache.ts) and the API edge Worker
 * (cloud/workers/api-edge.ts, #62) both use it, so the two caches agree on
 * which requests are the same.
 */

const WHITESPACE = /\s+/gu

/** `q` as the caches and the pipeline see it: trimmed, single-spaced and lower case. */
export function normalizeQuery(q: string): string {
  return q.trim().replace(WHITESPACE, ' ').toLowerCase()
}

/** A coordinate rounded to `step` (a power of ten), without float noise (`0.30000000000000004`). */
export function roundCoordinate(value: number, step: number): number {
  const rounded = Number((Math.round(value / step) * step).toFixed(Math.round(-Math.log10(step))))
  // Never `-0`: it would print as "0" in one place and "-0" in another.
  return rounded === 0 ? 0 : rounded
}
