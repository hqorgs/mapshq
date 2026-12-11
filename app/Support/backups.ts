/**
 * Backup freshness for `GET /api/health/backup` (#95), which StatusHQ polls.
 *
 * Stacks takes the dumps (`buddy db:backup`, encrypted, copied to the
 * backups bucket) and proves them (`buddy db:restore-test`: restore into a
 * scratch database, compare row counts with the dump's manifest). Every
 * restore test writes a receipt to `<backups dir>/receipts/`; app/Scheduler.ts
 * runs one a day against the newest dump in the bucket. Healthy means the
 * newest receipt passed, ran within `maxAgeHours`, and tested a dump no older
 * than that: a backup that stopped, a test that stopped, and a test that
 * failed all turn the monitor red.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { config } from '@stacksjs/config'

/** The receipt `buddy db:restore-test` writes (stacks `restore-test.ts`), the fields read here. */
export interface RestoreTestReceipt {
  testedAt: string
  passed: boolean
  file: string
  createdAt: string
  database: string
  scratch?: string
  seconds?: number
  tables: Record<string, { backup: number, restored?: number }>
  problems?: string[]
}

export interface BackupFreshnessReport {
  ok: boolean
  state: 'fresh' | 'stale' | 'missing' | 'failed'
  /** The dump the newest restore test restored. */
  latestDump: string | null
  dumpCreatedAt: string | null
  dumpAgeHours: number | null
  testedAt: string | null
  testAgeHours: number | null
  maxAgeHours: number
  tables: number
  rows: number
  reason: string
}

const DEFAULT_MAX_AGE_HOURS = 26

/** Where dumps and receipts are kept: what `buddy db:backup` and `db:restore-test` use. */
export function backupDir(): string {
  const configured = (config.database as { backups?: { dir?: string } } | undefined)?.backups?.dir
  return process.env.DB_BACKUP_DIR || configured || 'storage/backups/database'
}

/** The newest restore-test receipt in `dir`, or null when there is none. */
export function newestReceipt(dir = backupDir()): RestoreTestReceipt | null {
  const receipts = join(dir, 'receipts')
  if (!existsSync(receipts)) return null
  // Receipt names start with the test's time, so the last name is the newest.
  const names = readdirSync(receipts).filter(name => name.endsWith('.json')).sort()
  for (const name of names.reverse()) {
    try {
      const receipt = JSON.parse(readFileSync(join(receipts, name), 'utf8')) as RestoreTestReceipt
      if (typeof receipt.testedAt === 'string' && typeof receipt.passed === 'boolean') return receipt
    }
    catch {}
  }
  return null
}

function hoursSince(iso: string | null | undefined, now: Date): number | null {
  const at = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(at) ? Math.round((now.getTime() - at) / 36_000) / 100 : null
}

/** Judge a receipt (or its absence) against `maxAgeHours` at `now`. */
export function evaluateBackupHealth(receipt: RestoreTestReceipt | null, options: { maxAgeHours?: number, now?: Date } = {}): BackupFreshnessReport {
  const maxAgeHours = options.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS
  const now = options.now ?? new Date()
  if (!receipt) {
    return { ok: false, state: 'missing', latestDump: null, dumpCreatedAt: null, dumpAgeHours: null, testedAt: null, testAgeHours: null, maxAgeHours, tables: 0, rows: 0, reason: 'No restore test has run: there is no receipt in the backups directory.' }
  }
  const dumpAgeHours = hoursSince(receipt.createdAt, now)
  const testAgeHours = hoursSince(receipt.testedAt, now)
  const tables = Object.keys(receipt.tables ?? {}).length
  const rows = Object.values(receipt.tables ?? {}).reduce((sum, table) => sum + (Number(table.backup) || 0), 0)
  const base = { latestDump: receipt.file, dumpCreatedAt: receipt.createdAt, dumpAgeHours, testedAt: receipt.testedAt, testAgeHours, maxAgeHours, tables, rows }
  if (!receipt.passed)
    return { ok: false, state: 'failed', ...base, reason: `The restore test of ${receipt.file} failed: ${receipt.problems?.[0] ?? 'see its receipt'}` }
  if (testAgeHours === null || testAgeHours > maxAgeHours)
    return { ok: false, state: 'stale', ...base, reason: `The newest restore test ran ${testAgeHours ?? 'an unknown number of'} hours ago, more than ${maxAgeHours}.` }
  if (dumpAgeHours === null || dumpAgeHours > maxAgeHours)
    return { ok: false, state: 'stale', ...base, reason: `The newest dump in the bucket was taken ${dumpAgeHours ?? 'an unknown number of'} hours ago, more than ${maxAgeHours}.` }
  return { ok: true, state: 'fresh', ...base, reason: '' }
}

/** What `/api/health/backup` answers. */
export function readBackupHealth(options: { dir?: string, maxAgeHours?: number, now?: Date } = {}): BackupFreshnessReport {
  return evaluateBackupHealth(newestReceipt(options.dir), options)
}
