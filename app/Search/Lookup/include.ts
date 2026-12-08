/**
 * `include=` on search, reverse and retrieve: extra properties computed for
 * each result at response time, never stored in the index or the result
 * cache. `timezone` adds `properties.timezone` (#154), `boundaries` adds
 * `properties.boundaries` (#155).
 */

import { invalidParameter } from '../../Support/ApiError'
import { withBoundaries } from './BoundaryLookup'
import { withTimezones } from './TimezoneLookup'

export const INCLUDES = ['timezone', 'boundaries'] as const
export type Include = typeof INCLUDES[number]

/** The names asked for; any other name is refused. */
export function parseInclude(raw: unknown): Set<Include> {
  const names = new Set<Include>()
  for (const name of String(raw ?? '').split(',').map(part => part.trim().toLowerCase()).filter(Boolean)) {
    if (!(INCLUDES as readonly string[]).includes(name))
      throw invalidParameter('include', `include must be a comma-separated list of ${INCLUDES.join(', ')}`)
    names.add(name as Include)
  }
  return names
}

/** The results with the asked-for properties; the same array when nothing was asked for. */
export function withIncludes<T extends { center?: unknown, properties?: Record<string, unknown> }>(results: readonly T[], includes: ReadonlySet<Include>): readonly T[] {
  let out = results
  if (includes.has('timezone'))
    out = withTimezones(out)
  if (includes.has('boundaries'))
    out = withBoundaries(out)
  return out
}
