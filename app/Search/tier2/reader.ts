/**
 * Opens one Tier 2 file for reading (#49): read-only, `query_only`, checked
 * for the Tier 2 application id and format version, with its statements
 * prepared once. Used by the address-store worker.
 *
 * The file is a data artifact opened with `bun:sqlite`; opening it through a
 * named read-only framework connection is stacksjs/stacks#3574 (S30), and
 * only this function changes when it lands.
 */

import type { Statement } from 'bun:sqlite'
import { Database } from 'bun:sqlite'
import { statSync } from 'node:fs'
import { TIER2_APPLICATION_ID } from './build'
import { TIER2_FORMAT_VERSION } from './codec'

export interface StoreFile {
  db: Database
  /** `SELECT hn FROM street WHERE id = ?` */
  street: Statement
  /** `SELECT * FROM postcode WHERE code = ?`, when the shard has full unit postcodes (#30). */
  postcode?: Statement
  /** The global source table: index is `sourceId`, value is the slug. */
  sources: string[]
  close: () => void
}

/**
 * Cap per-connection user-space SQLite cache to interior b-tree pages (~0.4%
 * of shard size, clamped to 64 KiB .. 1 MiB) so 35 shards × workers don't
 * duplicate ~144 MiB of OS page cache inside Bun's heap on an 8 GiB box.
 */
function cacheSizeKiB(file: string): number {
  try {
    const bytes = statSync(file).size
    return Math.min(1024, Math.max(64, Math.ceil(bytes / 262_144)))
  }
  catch {
    return 256
  }
}

/** Open an immutable release file with SQLite's `immutable=1` URI flag when path is URI-safe. */
function openImmutableReadonly(file: string): Database {
  const uriSafe = !file.includes('?') && !file.includes('#')
  return new Database(uriSafe ? `file:${file}?mode=ro&immutable=1` : file, { readonly: true, safeIntegers: true })
}

export function openStoreFile(file: string, mmapBytes = 0): StoreFile {
  const db = openImmutableReadonly(file)
  try {
    db.run('PRAGMA query_only = 1')
    db.run(`PRAGMA cache_size = -${cacheSizeKiB(file)}`)
    db.run(`PRAGMA mmap_size = ${Math.max(0, Math.floor(mmapBytes))}`)
    const app = Number((db.query('PRAGMA application_id').get() as { application_id: bigint }).application_id)
    const version = Number((db.query('PRAGMA user_version').get() as { user_version: bigint }).user_version)
    if (app !== TIER2_APPLICATION_ID)
      throw new Error(`${file} is not a Tier 2 address store`)
    if (version !== TIER2_FORMAT_VERSION)
      throw new Error(`${file} has Tier 2 format version ${version}, this build reads ${TIER2_FORMAT_VERSION}`)
    const sources = (db.query('SELECT slug FROM source ORDER BY id').all() as Array<{ slug: string }>).map(s => s.slug)
    const hasPostcodes = db.query('SELECT 1 FROM sqlite_master WHERE type = \'table\' AND name = \'postcode\'').get() !== null
    const street = db.prepare('SELECT hn FROM street WHERE id = ?')
    const postcode = hasPostcodes ? db.prepare('SELECT * FROM postcode WHERE code = ?') : undefined
    return {
      db,
      street,
      postcode,
      sources,
      close: () => {
        street.finalize()
        postcode?.finalize()
        db.close()
      },
    }
  }
  catch (error) {
    db.close()
    throw error
  }
}
