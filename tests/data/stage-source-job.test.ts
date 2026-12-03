import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { refreshDatabase } from '@stacksjs/testing/database'
import { parseSteps } from '../../app/Data/BuildProgress'
import { duckdbExec } from '../../app/Data/duckdb'
import { stagedFile } from '../../app/Data/Staging'
import StageSourceJob from '../../app/Jobs/StageSourceJob'
import DataSource from '../../app/Models/DataSource'
import IndexBuild from '../../app/Models/IndexBuild'
import SourceRelease from '../../app/Models/SourceRelease'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

let root: string
let input: string
let savedDir: string

describe('StageSourceJob (#21)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    root = mkdtempSync(join(tmpdir(), 'mapshq-stage-job-'))
    // The job reads config.mapshq.build.dir; point it at a scratch directory for this file.
    savedDir = config.mapshq.build.dir
    config.mapshq.build.dir = root
    input = join(root, 'overture.parquet')
    await duckdbExec(`COPY (
  SELECT * FROM (VALUES
    ('a1', 'FR', 'Rue de la Paix', '1', NULL::VARCHAR, '75002', NULL::VARCHAR, [{'value': 'Paris'}], [{'property': '', 'dataset': 'fr/75/statewide'}], {'xmin': 2.3315, 'xmax': 2.3315, 'ymin': 48.869, 'ymax': 48.869}),
    ('a2', 'FR', 'Rue de la Paix', '3', NULL::VARCHAR, '75002', NULL::VARCHAR, [{'value': 'Paris'}], [{'property': '', 'dataset': 'fr/75/statewide'}], {'xmin': 2.3317, 'xmax': 2.3317, 'ymin': 48.8691, 'ymax': 48.8691}),
    ('a3', 'FR', 'Rue Perdue', '2', NULL::VARCHAR, '75002', NULL::VARCHAR, [{'value': 'Paris'}], [{'property': '', 'dataset': 'fr/75/statewide'}], {'xmin': 0.0, 'xmax': 0.0, 'ymin': 0.0, 'ymax': 0.0})
  ) v(id, country, street, number, unit, postcode, postal_city, address_levels, sources, bbox)
) TO '${input}' (FORMAT parquet, KV_METADATA {schema_versions: '{"overture-schema-system": "2.0.0"}'})`)
  })
  afterAll(() => {
    config.mapshq.build.dir = savedDir
    rmSync(root, { recursive: true, force: true })
  })

  it('stages a release, records counts on it and progress on the build, and resumes', async () => {
    const source = await DataSource.create({ slug: 'overture-fr', name: 'Overture addresses: France', country: 'FR', provider: 'overture', tier: 'address', status: 'conditional' })
    const release = await SourceRelease.create({ dataSourceId: source.id, version: '2026-11-18.0' })
    const build = await IndexBuild.create({ release: 'test-stage-1' })

    await StageSourceJob.dispatchNow({ indexBuildId: build.id as number, sourceReleaseId: release.id as number, input })

    const file = stagedFile(join(root, 'test-stage-1'), 'FR', 'overture-addresses')
    expect(existsSync(file)).toBe(true)
    const stored = SourceRelease.find(release.id as number)!
    expect(Number(stored.rowCount)).toBe(2)
    expect(stored.checksum).toMatch(/^[0-9a-f]{64}$/)
    expect(stored.schemaVersion).toBe('2.0.0')
    const after = IndexBuild.find(build.id as number)!
    expect(after.status).toBe('staging')
    expect(parseSteps(after.steps)).toEqual({ FR: { staging: 'done' } })

    // A rerun skips the staged country: the input no longer has to exist.
    await StageSourceJob.dispatchNow({ indexBuildId: build.id as number, sourceReleaseId: release.id as number, input: join(root, 'gone.parquet') })
    expect(SourceRelease.find(release.id as number)!.checksum).toBe(stored.checksum)
  })

  it('refuses a blocked source', async () => {
    const source = await DataSource.create({ slug: 'overture-pt', name: 'Overture addresses: Portugal', country: 'PT', provider: 'overture', tier: 'address', status: 'blocked' })
    const release = await SourceRelease.create({ dataSourceId: source.id, version: '2026-11-18.0' })
    const build = await IndexBuild.create({ release: 'test-stage-2' })
    expect(StageSourceJob.dispatchNow({ indexBuildId: build.id as number, sourceReleaseId: release.id as number, input })).rejects.toThrow('blocked')
  })
})
