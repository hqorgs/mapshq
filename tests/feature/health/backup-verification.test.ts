import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { http } from '@stacksjs/testing'
import {
  backupCheckStatePath,
  BackupVerificationError,
  readBackupHealth,
  runBackupVerification,
  writeBackupCheckReport,
} from '../../../app/Support/backups'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = join(tmpdir(), `mapshq-backup-test-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`)
  mkdirSync(dir, { recursive: true })
  tempDirs.push(dir)
  return dir
}

const VALID_SQL = `
CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE api_keys (id INTEGER PRIMARY KEY, hint TEXT);
INSERT INTO users VALUES (1, 'ops@mapshq.org');
INSERT INTO teams VALUES (1, 'MapsHQ');
INSERT INTO projects VALUES (1, 'Production');
INSERT INTO api_keys VALUES (1, 'mapshq_pk_ab12…99zz');
`

afterEach(() => {
  for (const dir of tempDirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
  rmSync(backupCheckStatePath(), { force: true })
})

describe('backup verification job and StatusHQ freshness probe (#95)', () => {
  it('restores a gzipped SQL dump into a throwaway database and checks row counts', async () => {
    const dir = makeTempDir()
    const dumpPath = join(dir, '2026-12-09.sql.gz')
    const statePath = join(dir, 'backup-check.json')
    writeFileSync(dumpPath, gzipSync(Buffer.from(VALID_SQL, 'utf8')))

    const reported: Error[] = []
    const report = await runBackupVerification({
      backupDir: dir,
      statePath,
      onReportError: err => reported.push(err),
    })

    expect(report.ok).toBe(true)
    expect(report.state).toBe('fresh')
    expect(report.latestKey).toBe('2026-12-09.sql.gz')
    expect(report.tableCounts).toEqual({ users: 1, teams: 1, projects: 1, api_keys: 1 })
    expect(reported).toEqual([])

    const cached = readBackupHealth({ statePath })
    expect(cached.ok).toBe(true)
    expect(cached.state).toBe('fresh')
  })

  it('fails loudly and alerts BugHQ on a corrupt or missing backup dump', async () => {
    const emptyDir = makeTempDir()
    const statePath = join(emptyDir, 'backup-check.json')
    const reported: Array<{ err: Error, ctx: Record<string, unknown> }> = []

    await expect(runBackupVerification({
      backupDir: emptyDir,
      statePath,
      onReportError: (err, ctx) => reported.push({ err, ctx }),
    })).rejects.toBeInstanceOf(BackupVerificationError)
    expect(reported).toHaveLength(1)
    expect(readBackupHealth({ statePath }).state).toBe('failed')

    const corruptDir = makeTempDir()
    writeFileSync(join(corruptDir, 'corrupt.sql'), 'NOT VALID SQL ;;; CREATE TABLE broken (')
    const corruptState = join(corruptDir, 'backup-check.json')

    await expect(runBackupVerification({
      backupDir: corruptDir,
      statePath: corruptState,
      onReportError: (err, ctx) => reported.push({ err, ctx }),
    })).rejects.toBeInstanceOf(BackupVerificationError)
    expect(reported).toHaveLength(2)
    expect(readBackupHealth({ statePath: corruptState }).ok).toBe(false)
  })

  it('serves 200 on GET /api/health/backup when fresh and 503 when missing or stale', async () => {
    rmSync(backupCheckStatePath(), { force: true })
    const missingRes = await http.get('/api/health/backup')
    expect(missingRes.status).toBe(503)

    writeBackupCheckReport({
      ok: true,
      state: 'fresh',
      latestKey: '2026-12-09.sql.gz',
      lastModified: new Date().toISOString(),
      checkedAt: new Date().toISOString(),
      ageHours: 0.2,
      maxAgeHours: 26,
      sizeBytes: 4096,
      tableCounts: { users: 10, teams: 5, projects: 7, api_keys: 12 },
      reason: '',
    })
    const freshRes = await http.get('/api/health/backup')
    expect(freshRes.status).toBe(200)
    const body = await freshRes.json() as { ok: boolean, state: string, latestKey: string }
    expect(body.ok).toBe(true)
    expect(body.state).toBe('fresh')
    expect(body.latestKey).toBe('2026-12-09.sql.gz')

    // Stale backup (> 26h old) flips to 503 automatically
    writeBackupCheckReport({
      ok: true,
      state: 'fresh',
      latestKey: '2026-12-05.sql.gz',
      lastModified: new Date(Date.now() - 48 * 3_600_000).toISOString(),
      checkedAt: new Date().toISOString(),
      ageHours: 48,
      maxAgeHours: 26,
      sizeBytes: 4096,
      tableCounts: { users: 10, teams: 5, projects: 7, api_keys: 12 },
      reason: '',
    })
    const staleRes = await http.get('/api/health/backup')
    expect(staleRes.status).toBe(503)
  })
})
