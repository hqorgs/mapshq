/**
 * The Tier 1 engine chosen by `config.mapshq.engine` (#14).
 *
 * Callers ask for `streetIndex()` and never name an engine, so switching
 * `MAPS_ENGINE` changes the adapter with no code change. Each engine is one
 * case here; an engine whose adapter has not landed fails at the first call
 * with the issue that delivers it, rather than serving from the wrong place.
 */

import type { StreetIndex } from './StreetIndex'
import { config } from '@stacksjs/config'
import { MemoryStreetIndex } from './MemoryStreetIndex'
import { SqliteStreetIndex } from './SqliteStreetIndex'
import { TypesenseStreetIndex } from './TypesenseStreetIndex'
import { ZigSearchStreetIndex } from './ZigSearchStreetIndex'

export type EngineName = 'typesense' | 'zig-search' | 'sqlite' | 'meilisearch' | 'memory'

export class EngineUnavailableError extends Error {
  constructor(engine: string, reason: string) {
    super(`Tier 1 engine "${engine}" is not available: ${reason}`)
    this.name = 'EngineUnavailableError'
  }
}

/** A new adapter for `engine`. */
export function createStreetIndex(engine: EngineName | string): StreetIndex {
  switch (engine) {
    case 'memory':
      return new MemoryStreetIndex()
    case 'typesense':
      return new TypesenseStreetIndex()
    case 'zig-search':
      return new ZigSearchStreetIndex({
        url: process.env.ZIG_SEARCH_URL || 'http://127.0.0.1:8108',
        apiKey: process.env.ZIG_SEARCH_API_KEY || process.env.ZIG_SEARCH_ADMIN_KEY || '',
      })
    case 'sqlite':
      return new SqliteStreetIndex(config.mapshq.sqlite)
    case 'meilisearch':
      throw new EngineUnavailableError(engine, 'no Meilisearch adapter yet; it is the fallback ADR 0001 names if Typesense misses the benchmarks')
    default:
      throw new EngineUnavailableError(engine, 'MAPS_ENGINE must be typesense, zig-search, sqlite, meilisearch or memory')
  }
}

let current: { engine: string, index: StreetIndex } | undefined

/** The process's street index, built once from `config.mapshq.engine`. */
export function streetIndex(): StreetIndex {
  const engine = config.mapshq.engine
  if (current?.engine !== engine)
    current = { engine, index: createStreetIndex(engine) }
  return current.index
}
