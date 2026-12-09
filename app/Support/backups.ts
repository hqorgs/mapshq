/**
 * Backup verification and freshness monitoring (#95).
 *
 * Verifies the latest database SQL dump by restoring it into an isolated
 * throwaway SQLite database and confirming required tables contain rows,
 * alerting loudly via BugHQ (`report()`) on any missing, stale, or corrupt
 * dump. Also records the latest verification state for `GET /api/health/backup`
 * so StatusHQ monitors backup freshness.
 */

import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { flushErrorReporters } from '@stacksjs/error-handling/reporters'
import { report } from '@stacksjs/logging'

export class BackupVerificationError extends Error {
  override name = 'BackupVerificationError'
}

export interface BackupArtifactInfo {
  key: string
  path: string
  lastModified: string
  sizeBytes: number
}

export interface BackupFreshnessReport {
  ok: boolean
  state: 'fresh' | 'stale' | 'missing' | 'failed'
  latestKey: string | null
  lastModified: string | null
  checkedAt: string | null
  ageHours: number | null
  maxAgeHours: number
  sizeBytes: number | null
  tableCounts: Record<string, number>
  reason: string
}

export interface VerifyDumpOptions {
  /** Tables that must exist in the restored throwaway database with >= 1 row. */
  requiredTables?: readonly string[]
}

const DEFAULT_REQUIRED_TABLES = ['users', 'teams', 'projects', 'api_keys'] as const
const DEFAULT_MAX_AGE_HOURS = 26

/** Default path where the latest backup verification result is cached for `/api/health/backup`. */
export function backupCheckStatePath(): string {
  return 'storage/framework/runtime/backup-check.json'
}

/** Finds the newest `.sql` or `.sql.gz` dump inside a local backup directory. */
export function findLatestLocalBackup(dir: string): BackupArtifactInfo | null {
  if (!existsSync(dir))
    return null
  const entries = readdirSync(dir)
    .filter(name => /\.(?:sql|sql\.gz)$/i.test(name))
    .map((name) => {
      const full = join(dir, name)
      const st = statSync(full)
      return {
        key: name,
        path: full,
        lastModified: st.mtime.toISOString(),
        mtimeMs: st.mtimeMs,
        sizeBytes: st.size,
      }
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)

  const newest = entries[0]
  if (!newest)
    return null
  return {
    key: newest.key,
    path: newest.path,
    lastModified: newest.lastModified,
    sizeBytes: newest.sizeBytes,
  }
}

/**
 * Restores a `.sql` or `.sql.gz` dump into an isolated throwaway SQLite database,
 * checks row counts for every required table, and removes the throwaway copy.
 */
export function verifySqlDumpRestore(dumpPath: string, options: VerifyDumpOptions = {}): Record<string, number> {
  if (!existsSync(dumpPath))
    throw new BackupVerificationError(`Backup dump not found: ${dumpPath}`)

  const stat = statSync(dumpPath)
  if (stat.size === 0)
    throw new BackupVerificationError(`Backup dump is empty (0 bytes): ${dumpPath}`)

  let sqlText: string
  try {
    const raw = readFileSync(dumpPath)
    sqlText = dumpPath.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8')
  }
  catch (err) {
    throw new BackupVerificationError(`Backup dump could not be read or decompressed (${dumpPath}): ${err instanceof Error ? err.message : String(err)}`)
  }

  if (!sqlText.trim())
    throw new BackupVerificationError(`Backup dump contains no SQL statements: ${dumpPath}`)

  const requiredTables = options.requiredTables ?? DEFAULT_REQUIRED_TABLES
  const workDir = join(tmpdir(), `mapshq-backup-verify-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`)
  mkdirSync(workDir, { recursive: true })
  const dbPath = join(workDir, 'restore.sqlite')

  let db: Database | null = null
  try {
    db = new Database(dbPath)
    db.exec(sqlText)
    const counts: Record<string, number> = {}
    for (const table of requiredTables) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(table))
        throw new BackupVerificationError(`Unsafe table name in verification list: ${table}`)
      let row: { n: number } | null
      try {
        row = db.query(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number } | null
      }
      catch {
        throw new BackupVerificationError(`Restored backup is missing required table "${table}"`)
      }
      const n = Number(row?.n ?? 0)
      if (n < 1)
        throw new BackupVerificationError(`Restored backup table "${table}" has 0 rows`)
      counts[table] = n
    }
    return counts
  }
  catch (err) {
    if (err instanceof BackupVerificationError)
      throw err
    throw new BackupVerificationError(`Failed to restore backup dump (${dumpPath}): ${err instanceof Error ? err.message : String(err)}`)
  }
  finally {
    try { db?.close() }
    catch {}
    rmSync(workDir, { recursive: true, force: true })
  }
}

/** Evaluates freshness of the latest backup metadata against `maxAgeHours`. */
export function evaluateBackupFreshness(
  latest: Pick<BackupArtifactInfo, 'key' | 'lastModified' | 'sizeBytes'> | null,
  options: { maxAgeHours?: number, now?: Date, checkedAt?: string | null, tableCounts?: Record<string, number>, error?: string | null } = {},
): BackupFreshnessReport {
  const maxAgeHours = options.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS
  const now = options.now ?? new Date()
  const checkedAt = options.checkedAt ?? now.toISOString()
  const tableCounts = options.tableCounts ?? {}

  if (options.error) {
    return {
      ok: false,
      state: 'failed',
      latestKey: latest?.key ?? null,
      lastModified: latest?.lastModified ?? null,
      checkedAt,
      ageHours: latest ? Math.round(((now.getTime() - Date.parse(latest.lastModified)) / 3_600_000) * 10) / 10 : null,
      maxAgeHours,
      sizeBytes: latest?.sizeBytes ?? null,
      tableCounts,
      reason: options.error,
    }
  }

  if (!latest) {
    return {
      ok: false,
      state: 'missing',
      latestKey: null,
      lastModified: null,
      checkedAt,
      ageHours: null,
      maxAgeHours,
      sizeBytes: null,
      tableCounts,
      reason: 'No database backup dump was found.',
    }
  }

  const ageHours = Math.round(((now.getTime() - Date.parse(latest.lastModified)) / 3_600_000) * 10) / 10
  if (!Number.isFinite(ageHours) || ageHours > maxAgeHours) {
    return {
      ok: false,
      state: 'stale',
      latestKey: latest.key,
      lastModified: latest.lastModified,
      checkedAt,
      ageHours: Number.isFinite(ageHours) ? ageHours : null,
      maxAgeHours,
      sizeBytes: latest.sizeBytes,
      tableCounts,
      reason: `Latest backup ${latest.key} is ${ageHours}h old (max ${maxAgeHours}h).`,
    }
  }

  return {
    ok: true,
    state: 'fresh',
    latestKey: latest.key,
    lastModified: latest.lastModified,
    checkedAt,
    ageHours,
    maxAgeHours,
    sizeBytes: latest.sizeBytes,
    tableCounts,
    reason: '',
  }
}

/** Writes the latest backup check report so `/api/health/backup` answers without scanning storage. */
export function writeBackupCheckReport(result: BackupFreshnessReport, filePath = backupCheckStatePath()): void {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
}

/** Reads the cached backup check report and re-evaluates age against `now`. */
export function readBackupHealth(options: { statePath?: string, maxAgeHours?: number, now?: Date } = {}): BackupFreshnessReport {
  const statePath = options.statePath ?? backupCheckStatePath()
  const maxAgeHours = options.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS
  const now = options.now ?? new Date()

  if (!existsSync(statePath))
    return evaluateBackupFreshness(null, { maxAgeHours, now, checkedAt: null })

  try {
    const stored = JSON.parse(readFileSync(statePath, 'utf8')) as BackupFreshnessReport
    const latest = stored.latestKey && stored.lastModified
      ? { key: stored.latestKey, lastModified: stored.lastModified, sizeBytes: stored.sizeBytes ?? 0 }
      : null
    return evaluateBackupFreshness(latest, {
      maxAgeHours,
      now,
      checkedAt: stored.checkedAt,
      tableCounts: stored.tableCounts,
      error: stored.state === 'failed' ? (stored.reason || 'Last backup verification failed.') : null,
    })
  }
  catch (err) {
    return evaluateBackupFreshness(null, {
      maxAgeHours,
      now,
      checkedAt: null,
      error: `Could not parse backup check state: ${err instanceof Error ? err.message : String(err)}`,
    })
  }
}

export interface RunBackupVerificationOptions extends VerifyDumpOptions {
  backupDir?: string
  statePath?: string
  maxAgeHours?: number
  now?: Date
  onReportError?: (error: Error, context: Record<string, unknown>) => void
}

/**
 * End-to-end daily backup verification (#95): finds the newest dump, restores it
 * into a throwaway database, checks row counts, writes state for `/api/health/backup`,
 * and reports loudly to BugHQ on any failure.
 */
export async function runBackupVerification(options: RunBackupVerificationOptions = {}): Promise<BackupFreshnessReport> {
  const backupDir = options.backupDir ?? 'storage/backups'
  const statePath = options.statePath ?? backupCheckStatePath()
  const maxAgeHours = options.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS
  const now = options.now ?? new Date()
  const latest = findLatestLocalBackup(backupDir)

  const alertFailure = async (err: BackupVerificationError): Promise<never> => {
    const failedReport = evaluateBackupFreshness(latest, {
      maxAgeHours,
      now,
      checkedAt: now.toISOString(),
      error: err.message,
    })
    writeBackupCheckReport(failedReport, statePath)
    const context = { backupDir, latestKey: latest?.key ?? null, state: failedReport.state }
    if (options.onReportError) {
      options.onReportError(err, context)
    }
    else {
      report(err, { label: '[backup-verify] backup verification failed', context })
      await flushErrorReporters()
    }
    throw err
  }

  if (!latest)
    return await alertFailure(new BackupVerificationError(`No backup dumps found in ${backupDir}`))

  const freshness = evaluateBackupFreshness(latest, { maxAgeHours, now, checkedAt: now.toISOString() })
  if (!freshness.ok)
    return await alertFailure(new BackupVerificationError(freshness.reason))

  try {
    const tableCounts = verifySqlDumpRestore(latest.path, options)
    const okReport = evaluateBackupFreshness(latest, {
      maxAgeHours,
      now,
      checkedAt: now.toISOString(),
      tableCounts,
    })
    writeBackupCheckReport(okReport, statePath)
    return okReport
  }
  catch (err) {
    const wrapped = err instanceof BackupVerificationError
      ? err
      : new BackupVerificationError(err instanceof Error ? err.message : String(err))
    return await alertFailure(wrapped)
  }
}
