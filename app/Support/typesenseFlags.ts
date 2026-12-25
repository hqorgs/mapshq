/**
 * The flags production's Typesense runs with (config/cloud.ts), for the
 * engines started elsewhere to stand in for it: the benchmarks (#6, #7) and
 * the index build's gate (#38). With Typesense's own defaults they would
 * measure and judge another engine: `enable-lazy-filter` alone changes how
 * every search with a filter runs.
 */

import { tsCloud } from '../../config/cloud'

/** They refuse writes on a full machine, so they belong to the machine and not to the engine. */
const HOST_GUARDS = new Set(['memory-used-max-percentage', 'disk-used-max-percentage'])

export function productionTypesenseFlags(): string[] {
  const { typesense } = (tsCloud.infrastructure?.compute?.managedServices ?? {}) as { typesense?: { cacheNumEntries?: number, threadPoolSize?: number, flags?: Record<string, string | number | boolean> } }
  if (!typesense)
    throw new Error('config/cloud.ts declares no Typesense')
  const flags: Record<string, string | number | boolean | undefined> = {
    'cache-num-entries': typesense.cacheNumEntries,
    'thread-pool-size': typesense.threadPoolSize,
    ...typesense.flags,
  }
  return Object.entries(flags)
    .filter(([name, value]) => value !== undefined && value !== false && !HOST_GUARDS.has(name))
    .map(([name, value]) => value === true ? `--${name}` : `--${name}=${value}`)
}
