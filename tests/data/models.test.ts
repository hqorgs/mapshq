import { beforeAll, describe, expect, it } from 'bun:test'
import { refreshDatabase } from '@stacksjs/testing/database'
import DataSource from '../../app/Models/DataSource'
import IndexBuild from '../../app/Models/IndexBuild'
import SourceRelease from '../../app/Models/SourceRelease'

// Wrapped in an async function so a synchronous throw from create() (stacksjs/stacks issue filed
// alongside this test) still reaches `.rejects`.
const attempt = (fn: () => unknown): Promise<unknown> => (async () => fn())()

const unique = (): string => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

describe('data pipeline models', () => {
  beforeAll(refreshDatabase)

  it('stores a source with its releases', async () => {
    const slug = `overture-fr-${unique()}`
    const source = await DataSource.create({ slug, name: 'Overture addresses: France', country: 'FR', provider: 'overture', tier: 'address', licenseSpdx: 'etalab-2.0', shareAlike: false, status: 'approved' })
    await SourceRelease.create({ dataSourceId: source.id, version: '2026-11-18.0', rowCount: 26_055_980 })
    const releases = await SourceRelease.where('data_source_id', source.id).get()
    expect(releases.map(r => r.version)).toEqual(['2026-11-18.0'])
  })

  it('refuses a duplicate source slug and a duplicate release version', async () => {
    const slug = `dup-${unique()}`
    const source = await DataSource.create({ slug, name: 'One', country: 'US', provider: 'nad', tier: 'address', status: 'pending' })
    await expect(attempt(() => DataSource.create({ slug, name: 'Two', country: 'US', provider: 'nad', tier: 'address', status: 'pending' }))).rejects.toThrow()
    await SourceRelease.create({ dataSourceId: source.id, version: 'r19' })
    await expect(attempt(() => SourceRelease.create({ dataSourceId: source.id, version: 'r19' }))).rejects.toThrow()
  })

  it('creates a build that starts queued', async () => {
    const release = `test-${unique()}`
    await IndexBuild.create({ release })
    const stored = await IndexBuild.where('release', release).first()
    expect(stored?.status).toBe('queued')
  })
})
