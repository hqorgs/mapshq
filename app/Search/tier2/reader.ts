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
  /** `SELECT street_id FROM postcode_street WHERE code = ?`, alongside `postcode`. */
  postcodeStreets?: Statement
  /** `SELECT street_id FROM street_key WHERE postcode = ? AND name = ?`: address verification's key index (#141). Absent in files built before it. */
  streetKey?: Statement
  /** `SELECT entries FROM cell WHERE quadkey = ?`: zoom-16 spatial cells for reverse geocoding (#140). Absent in files built before it. */
  cell?: Statement
  /** The same for streets without addresses (#275). Absent in files built before it. */
  streetCell?: Statement
  /** `SELECT line FROM geometry WHERE street_id = ?`: simplified street centrelines for interpolation (#146). Absent when not built. */
  geometry?: Statement
  /** The global source table: index is `sourceId`, value is the slug. */
  sources: string[]
  close: () => void
}

/**
 * Cap per-connection user-space SQLite cache to interior b-tree pages (~0.1%
 * of shard size, clamped to 32 KiB .. 256 KiB) so 35 shards don't duplicate
 * OS page cache inside Bun's heap on an 8 GiB box.
 */
function cacheSizeKiB(file: string): number {
  try {
    const bytes = statSync(file).size
    return Math.min(256, Math.max(32, Math.ceil(bytes / 1_048_576)))
  }
  catch {
    return 128
  }
}

/**
 * Open a release file read-only. A `file:...?immutable=1` URI is not used:
 * Bun's SQLite on Linux does not parse URI filenames, so the open fails there.
 */
function openReadonly(file: string): Database {
  return new Database(file, { readonly: true, safeIntegers: true })
}

export function openStoreFile(file: string, mmapBytes = 0): StoreFile {
  const db = openReadonly(file)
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
    const hasTable = (name: string): boolean => db.query('SELECT 1 FROM sqlite_master WHERE type = \'table\' AND name = ?').get(name) !== null
    const street = db.prepare('SELECT hn FROM street WHERE id = ?')
    const postcode = hasTable('postcode') ? db.prepare('SELECT * FROM postcode WHERE code = ?') : undefined
    const postcodeStreets = hasTable('postcode_street') ? db.prepare('SELECT street_id FROM postcode_street WHERE code = ? ORDER BY street_id') : undefined
    const streetKey = hasTable('street_key') ? db.prepare('SELECT street_id FROM street_key WHERE postcode = ? AND name = ? ORDER BY street_id') : undefined
    const cell = hasTable('cell') ? db.prepare('SELECT entries FROM cell WHERE quadkey = ?') : undefined
    const streetCell = hasTable('street_cell') ? db.prepare('SELECT entries FROM street_cell WHERE quadkey = ?') : undefined
    const geometry = hasTable('geometry') ? db.prepare('SELECT line FROM geometry WHERE street_id = ?') : undefined
    return {
      db,
      street,
      postcode,
      postcodeStreets,
      streetKey,
      cell,
      streetCell,
      geometry,
      sources,
      close: () => {
        street.finalize()
        postcode?.finalize()
        postcodeStreets?.finalize()
        streetKey?.finalize()
        cell?.finalize()
        streetCell?.finalize()
        geometry?.finalize()
        db.close()
      },
    }
  }
  catch (error) {
    db.close()
    throw error
  }
}
