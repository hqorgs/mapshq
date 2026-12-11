import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { http } from '@stacksjs/testing'
import { evaluateBackupHealth, newestReceipt, readBackupHealth } from '../../../app/Support/backups'

const tempDirs: string[] = []
const previousDir = process.env.DB_BACKUP_DIR

function backupsDir(): string {
  const dir = join(tmpdir(), `mapshq-backup-test-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`)
  mkdirSync(join(dir, 'receipts'), { recursive: true })
  tempDirs.push(dir)
  return dir
}

/** A receipt as `buddy db:restore-test` writes it. */
function writeReceipt(dir: string, at: Date, overrides: Record<string, unknown> = {}): void {
  const receipt = {
    version: 1,
    testedAt: at.toISOString(),
    passed: true,
    file: `${new Date(at.getTime() - 30 * 60_000).toISOString().replace(/[:.]/g, '-').replace('Z', '')}.postgres.sql.gz.enc`,
    createdAt: new Date(at.getTime() - 30 * 60_000).toISOString(),
    engine: 'postgres',
    database: 'mapshq',
    scratch: 'mapshq_restore_test',
    checksum: true,
    encrypted: true,
    keyId: 'k1',
    tables: { users: { backup: 3, restored: 3 }, teams: { backup: 2, restored: 2 }, api_keys: { backup: 4, restored: 4 } },
    problems: [],
    seconds: 2,
    ...overrides,
  }
  writeFileSync(join(dir, 'receipts', `${receipt.testedAt.replace(/[:.]/g, '-').replace('Z', '')}.json`), JSON.stringify(receipt))
}

afterEach(() => {
  for (const dir of tempDirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
  if (previousDir === undefined) delete process.env.DB_BACKUP_DIR
  else process.env.DB_BACKUP_DIR = previousDir
})

describe('backup freshness from Stacks restore-test receipts (#95)', () => {
  it('is missing without a receipt, fresh after a passing test of a recent dump', () => {
    const dir = backupsDir()
    expect(readBackupHealth({ dir })).toMatchObject({ ok: false, state: 'missing' })

    const now = new Date('2026-12-11T12:00:00Z')
    writeReceipt(dir, new Date('2026-12-11T03:00:00Z'))
    const health = readBackupHealth({ dir, now })
    expect(health).toMatchObject({ ok: true, state: 'fresh', tables: 3, rows: 9, testAgeHours: 9, dumpAgeHours: 9.5 })
  })

  it('reads the newest receipt, and a failed test turns it red', () => {
    const dir = backupsDir()
    writeReceipt(dir, new Date('2026-12-10T03:00:00Z'))
    writeReceipt(dir, new Date('2026-12-11T03:00:00Z'), { passed: false, problems: ['users: 3 rows in the backup, 0 restored'] })
    expect(newestReceipt(dir)?.testedAt).toBe('2026-12-11T03:00:00.000Z')
    const health = readBackupHealth({ dir, now: new Date('2026-12-11T04:00:00Z') })
    expect(health).toMatchObject({ ok: false, state: 'failed' })
    expect(health.reason).toContain('users: 3 rows')
  })

  it('is stale when the tests stopped, or when they keep testing an old dump', () => {
    const dir = backupsDir()
    writeReceipt(dir, new Date('2026-12-09T03:00:00Z'))
    expect(readBackupHealth({ dir, now: new Date('2026-12-11T04:00:00Z') })).toMatchObject({ ok: false, state: 'stale' })

    const oldDump = evaluateBackupHealth({
      testedAt: '2026-12-11T03:00:00Z',
      createdAt: '2026-12-08T02:30:00Z',
      passed: true,
      file: 'old.postgres.sql.gz.enc',
      database: 'mapshq',
      tables: {},
    }, { now: new Date('2026-12-11T04:00:00Z') })
    expect(oldDump.state).toBe('stale')
    expect(oldDump.reason).toContain('newest dump')
  })

  it('serves 200 on GET /api/health/backup when fresh and 503 when missing', async () => {
    const dir = backupsDir()
    process.env.DB_BACKUP_DIR = dir
    expect((await http.get('/api/health/backup')).status).toBe(503)

    writeReceipt(dir, new Date(Date.now() - 60 * 60_000))
    const fresh = await http.get('/api/health/backup')
    expect(fresh.status).toBe(200)
    expect(await fresh.json()).toMatchObject({ ok: true, state: 'fresh', tables: 3 })
  }, 30_000)
})
