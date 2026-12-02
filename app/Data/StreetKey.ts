/**
 * The canonical street key and its id (#33).
 *
 * One street in one locality has one id, and the same id is the Tier 1
 * document id (as a decimal string) and the Tier 2 primary key (as an
 * integer). Everything that derives a street id, the release build, the
 * address store builder and the benchmarks, calls `streetId` from here so
 * the two tiers can never disagree.
 *
 * The key is `country|region|locality|street`, each part folded by the
 * shared normalizer (#31), the country upper-cased. The id is XXH64 (seed 0)
 * of the key's UTF-8 bytes with the top bit cleared: 63 bits, so it is a
 * positive SQLite `INTEGER PRIMARY KEY` and the same decimal string
 * everywhere. XXH64 is a fixed, published algorithm; the test pins its
 * reference vectors so a runtime change cannot silently re-key a release.
 */

import { foldText } from '../Search/normalize'

const MASK_63 = (1n << 63n) - 1n

/** The parts of a street key, as they come from a source (not yet folded). */
export interface StreetKeyParts {
  /** ISO 3166-1 alpha-2. */
  country: string
  region?: string | null
  locality?: string | null
  street: string
}

/** The canonical key: folded parts joined by `|`. */
export function canonicalStreetKey(parts: StreetKeyParts): string {
  return `${parts.country.trim().toUpperCase()}|${foldText(parts.region ?? '')}|${foldText(parts.locality ?? '')}|${foldText(parts.street)}`
}

/** The 63-bit id of an already canonical key. */
export function streetIdOfKey(key: string): bigint {
  return Bun.hash.xxHash64(key) & MASK_63
}

/** The street id for a street's parts. */
export function streetId(parts: StreetKeyParts): bigint {
  return streetIdOfKey(canonicalStreetKey(parts))
}

/** Thrown when two different canonical keys hash to one id; the build must stop. */
export class StreetIdCollisionError extends Error {
  constructor(readonly id: bigint, readonly first: string, readonly second: string) {
    super(`Street id ${id} is shared by "${first}" and "${second}"`)
    this.name = 'StreetIdCollisionError'
  }
}

/**
 * Collects the ids of a build and fails on the first collision, as #33
 * requires. Memory is one map entry per distinct street.
 */
export class StreetIdRegistry {
  private readonly keys = new Map<bigint, string>()

  /** The id for `parts`; throws `StreetIdCollisionError` when another key already owns it. */
  add(parts: StreetKeyParts): bigint {
    return this.addKey(canonicalStreetKey(parts))
  }

  /** The id for an already canonical key (such as a split street's `key#cell`); same collision rule. */
  addKey(key: string): bigint {
    const id = streetIdOfKey(key)
    const seen = this.keys.get(id)
    if (seen === undefined)
      this.keys.set(id, key)
    else if (seen !== key)
      throw new StreetIdCollisionError(id, seen, key)
    return id
  }

  get size(): number {
    return this.keys.size
  }
}
