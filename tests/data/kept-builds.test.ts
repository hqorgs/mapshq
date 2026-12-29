import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { Storage } from '@stacksjs/storage'
import { ARTIFACT_DISK } from '../../app/Data/Artifacts'
import { buildDir } from '../../app/Data/BuildProgress'
import { keepBuild, restoreBuild } from '../../app/Data/KeptBuilds'

const RELEASE = '2026-12-16.98'
const root = mkdtempSync(join(tmpdir(), 'mapshq-kept-builds-'))
const bucket = join(root, 'bucket')
const kept = join(bucket, config.mapshq.artifacts.unfinishedPrefix, RELEASE)
const before = config.mapshq.build.dir

beforeAll(() => {
  mkdirSync(bucket, { recursive: true })
  Storage.configure(ARTIFACT_DISK, { driver: 'local', root: bucket, visibility: 'private' })
  config.mapshq.build.dir = join(root, 'builds')
})
afterAll(() => {
  config.mapshq.build.dir = before
  Storage.reset()
  rmSync(root, { recursive: true, force: true })
})

describe('what a failed build had finished (#457)', () => {
  it('comes back as it was on another machine, database and all', async () => {
    const dir = buildDir(RELEASE)
    mkdirSync(join(dir, 'conflate', 'country=FR'), { recursive: true })
    writeFileSync(join(dir, 'conflate', 'country=FR', 'streets.parquet'), 'streets of France')
    writeFileSync(join(dir, 'conflate', 'country=FR', 'keys.parquet.part'), 'half of the keys')
    writeFileSync(join(dir, 'report.json'), '{}')
    const database = join(root, 'builder.sqlite')
    const db = new Database(database)
    // Rows still in the journal belong to it.
    db.run('PRAGMA journal_mode = WAL')
    db.run('CREATE TABLE index_builds (release TEXT)')
    db.run('INSERT INTO index_builds VALUES (?)', [RELEASE])
    const { files } = await keepBuild(RELEASE, { database, commit: 'abc' })
    db.close()
    expect(files.map(file => file.path)).toEqual(['build/conflate/country=FR/streets.parquet', 'build/report.json', 'builder.sqlite'])
    expect(existsSync(`${database}.kept`)).toBe(false)

    rmSync(dir, { recursive: true })
    const elsewhere = join(root, 'other', 'builder.sqlite')
    expect(await restoreBuild(RELEASE, { database: elsewhere })).toMatchObject({ release: RELEASE, commit: 'abc' })
    expect(readFileSync(join(dir, 'conflate', 'country=FR', 'streets.parquet'), 'utf8')).toBe('streets of France')
    const restored = new Database(elsewhere, { readonly: true })
    expect(restored.query('SELECT release FROM index_builds').all()).toEqual([{ release: RELEASE }])
    restored.close()
  })

  it('is refused when a file is not what the list says, or there is none', async () => {
    writeFileSync(join(kept, 'build', 'report.json'), '{"other": true}')
    await expect(restoreBuild(RELEASE, { database: join(root, 'third.sqlite') })).rejects.toThrow('report.json')
    await expect(restoreBuild('2026-12-16.97', { database: join(root, 'third.sqlite') })).rejects.toThrow('nothing is kept')
  })

  it('takes nothing that would land outside the build folder', async () => {
    const list = join(kept, 'kept.json')
    const said = JSON.parse(readFileSync(list, 'utf8'))
    writeFileSync(list, JSON.stringify({ ...said, files: [{ path: 'build/../../outside', bytes: 1, sha256: 'x' }] }))
    await expect(restoreBuild(RELEASE, { database: join(root, 'third.sqlite') })).rejects.toThrow('outside the build folder')
    expect(existsSync(join(root, 'outside'))).toBe(false)
  })
})
