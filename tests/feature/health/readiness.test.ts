import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { configureHealth, loadHealthConfig } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { buildManifest, writeManifest } from '../../../app/Data/Manifest'
import { SearchNotReady } from '../../../app/Health/probes'
import { streetIndex } from '../../../app/Search/engine'
import { setAddressStore } from '../../../app/Search/runtime'
import { freshBillingState } from '../../fixtures/billing'
import { sampleStore } from '../../fixtures/sample'

/**
 * Readiness for the search stack (#68): `/api/health/ready` fails, with the
 * failing probe named, when the engine, the Tier 2 store or the release
 * pointer is not right, while `/api/health/live` stays up.
 */

interface Report { status: 'ok' | 'degraded' | 'critical', services: Array<{ name: string, status: 'healthy' | 'failing', required: boolean, latencyMs: number, message?: string, reason?: string }> }

const dir = mkdtempSync(join(tmpdir(), 'mapshq-readiness-'))
const pointerFile = join(dir, 'current.json')
const originalPointer = config.mapshq.release.pointer

function pointTo(release: string | null): void {
  if (release === null) {
    config.mapshq.release.pointer = join(dir, 'missing.json')
    return
  }
  writeFileSync(pointerFile, JSON.stringify({ release, dir, activatedAt: new Date().toISOString() }))
  config.mapshq.release.pointer = pointerFile
}

async function ready(): Promise<{ status: number, report: Report, ms: number }> {
  const started = performance.now()
  const res = await http.get('/api/health/ready')
  return { status: res.status, report: await res.json() as Report, ms: performance.now() - started }
}

const service = (report: Report, name: string) => report.services.find(s => s.name === name)
const failing = (report: Report) => report.services.filter(s => s.status === 'failing').map(s => s.name).sort()

describe('readiness of the search stack (#68)', () => {
  beforeAll(async () => {
    // Tier 1 and Tier 2 both serve the sample release.
    await freshBillingState('sample')
    pointTo('sample')
    setAddressStore(sampleStore())
    await loadHealthConfig()
    // Every case here changes a dependency and asks again at once.
    configureHealth({ cacheMs: 0, timeoutMs: config.mapshq.health.timeoutMs })
  }, 60_000)

  afterEach(() => {
    pointTo('sample')
    setAddressStore(sampleStore())
  })

  afterAll(() => {
    config.mapshq.release.pointer = originalPointer
    rmSync(dir, { recursive: true, force: true })
  })

  it('is ready when the engine, the store and the pointer agree, and lists each probe', async () => {
    pointTo('sample')
    const { status, report } = await ready()
    expect(status).toBe(200)
    expect(report.status).toBe('ok')
    for (const name of ['search-engine', 'address-store', 'release'])
      expect(service(report, name)).toMatchObject({ status: 'healthy', required: true })
  })

  it('/api/health is the same readiness answer', async () => {
    pointTo(null)
    const res = await http.get('/api/health')
    expect(res.status).toBe(503)
    expect(failing(await res.json() as Report)).toEqual(['release'])
  })

  it('without a release pointer it is not ready', async () => {
    pointTo(null)
    const { status, report } = await ready()
    expect(status).toBe(503)
    expect(report.status).toBe('critical')
    expect(failing(report)).toEqual(['release'])
  })

  it('a pointer naming a release Tier 1 and Tier 2 do not serve is a half-done swap', async () => {
    pointTo('2026-12-01')
    const { status, report } = await ready()
    expect(status).toBe(503)
    expect(failing(report)).toEqual(['release'])
  })

  it('without a Tier 2 store it is not ready', async () => {
    setAddressStore(null)
    const { status, report } = await ready()
    expect(status).toBe(503)
    expect(failing(report)).toEqual(['address-store', 'release'])
  })

  it('a store whose workers do not answer is not ready', async () => {
    setAddressStore({ lookupStreets: async () => ({ status: 'unavailable', reason: 'worker' }) } as never)
    const { status, report } = await ready()
    expect(status).toBe(503)
    expect(failing(report)).toEqual(['address-store', 'release'])
  })

  it('a hung store times out and the answer still comes within a second', async () => {
    setAddressStore({ lookupStreets: () => new Promise(() => {}) } as never)
    const { status, report, ms } = await ready()
    expect(status).toBe(503)
    expect(service(report, 'address-store')).toMatchObject({ status: 'failing', message: 'timeout' })
    expect(ms).toBeLessThan(1000)
  })

  it('an engine that is still loading reports warming on readiness while liveness stays up', async () => {
    const health = spyOn(streetIndex(), 'health').mockResolvedValue({ ok: false, ready: false, loading: true, detail: 'HTTP 503 (still loading or not ready)' })
    try {
      const { status, report } = await ready()
      expect(status).toBe(503)
      expect(failing(report)).toEqual(['search-engine'])
      expect(service(report, 'search-engine')).toMatchObject({ status: 'failing', message: 'failed', reason: 'warming' })

      const live = await http.get('/api/health/live')
      expect(live.status).toBe(200)
      expect((await live.json() as { status: string }).status).toBe('ok')
    }
    finally {
      health.mockRestore()
    }
  })

  it('an engine serving no release is not ready', async () => {
    const health = spyOn(streetIndex(), 'health').mockResolvedValue({ ok: true, ready: false, detail: 'no active release' })
    try {
      const { status, report } = await ready()
      expect(status).toBe(503)
      expect(failing(report)).toEqual(['search-engine'])
      expect(service(report, 'search-engine')).toMatchObject({ status: 'failing', message: 'failed', reason: 'no-active-release' })
    }
    finally {
      health.mockRestore()
    }
  })

  it('reports measured latency, safe probe reason slugs, and only the framework\'s own words for a failure', async () => {
    pointTo(null)
    const { report } = await ready()
    for (const s of report.services) {
      expect(s.latencyMs).toBeGreaterThanOrEqual(0)
      if (s.status === 'failing') {
        expect(['failed', 'timeout']).toContain(s.message!)
        expect(s.reason).toBe('no-release-pointer')
      }
    }
  })

  it('an engine holding fewer documents than the release\'s manifest lists is not ready (an import cut short)', async () => {
    const held = (await streetIndex().stats()).documents
    expect(held).toBeGreaterThan(0)
    const { releaseProbe } = await import('../../../app/Health/probes')
    // The live release's directory, with a manifest whose Tier 1 file lists `rows` documents.
    const withManifest = async (name: string, rows: number) => {
      const releaseDir = join(dir, name)
      mkdirSync(releaseDir, { recursive: true })
      writeFileSync(join(releaseDir, 'streets-eu-west.jsonl'), `${Array.from({ length: rows }, (_, i) => JSON.stringify({ id: String(i) })).join('\n')}\n`)
      writeManifest(releaseDir, await buildManifest(releaseDir, { release: 'sample', countries: {}, sources: [], commit: null }))
      return releaseDir
    }
    const whole = await withManifest('whole', held)
    await releaseProbe({ release: 'sample', dir: whole, activatedAt: '' })
    const cut = await withManifest('cut', held + 1000)
    const error = await releaseProbe({ release: 'sample', dir: cut, activatedAt: '' }).catch(e => e)
    expect(error).toBeInstanceOf(SearchNotReady)
    expect((error as SearchNotReady).reason).toBe('release-incomplete')
  })

  it('each probe names its reason for the logs', async () => {
    const { releaseProbe } = await import('../../../app/Health/probes')
    const error = await releaseProbe(null).catch(e => e)
    expect(error).toBeInstanceOf(SearchNotReady)
    expect((error as SearchNotReady).reason).toBe('no-release-pointer')
    const mismatch = await releaseProbe({ release: 'other', dir, activatedAt: '' }).catch(e => e)
    expect((mismatch as SearchNotReady).reason).toBe('release-mismatch')
  })
})
