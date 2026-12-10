import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { BytesSource, Compression, FileSource, PMTiles, TileType, writePMTiles } from 'ts-maps/server'
import { flushUsage } from '../../app/Billing/meter'
import { buildExtractById } from '../../app/Jobs/BuildExtractJob'
import { pruneExpiredExtracts } from '../../app/Jobs/PruneExtractsJob'
import Extract from '../../app/Models/Extract'
import { estimateExtractSize, signExtractDownload } from '../../app/Tiles/extracts'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let tempDir: string
let planetFile: string
let origExtractDir: string
let origPlanetSource: string
let teamKey: string
let otherTeamKey: string

const sampleTiles: Array<{ z: number, x: number, y: number, data: Uint8Array }> = [
  { z: 0, x: 0, y: 0, data: new Uint8Array([0x1A, 0x05, 0x77, 0x61, 0x74, 0x65, 0x72]) },
  { z: 1, x: 0, y: 0, data: new Uint8Array([0x1A, 0x04, 0x72, 0x6F, 0x61, 0x64]) },
  { z: 1, x: 1, y: 0, data: new Uint8Array([0x1A, 0x05, 0x70, 0x6C, 0x61, 0x63, 0x65]) },
  { z: 2, x: 2, y: 1, data: new Uint8Array([0x1A, 0x06, 0x6C, 0x75, 0x78, 0x65, 0x6D, 0x62]) },
  { z: 2, x: 0, y: 3, data: new Uint8Array([0x1A, 0x05, 0x73, 0x6F, 0x75, 0x74, 0x68]) },
]

beforeAll(async () => {
  await freshBillingState('extracts-test')
  tempDir = mkdtempSync(join(tmpdir(), 'mapshq-extracts-'))
  planetFile = join(tempDir, 'planet.pmtiles')
  const archive = await writePMTiles(sampleTiles, {
    tileType: TileType.Mvt,
    tileCompression: Compression.None,
    bounds: [-180, -85, 180, 85],
    center: [0, 0, 1],
    metadata: { name: 'Test Planet', attribution: '© OpenStreetMap contributors' },
  })
  writeFileSync(planetFile, archive)

  origExtractDir = config.mapshq.extracts.dir
  origPlanetSource = config.mapshq.extracts.planetSource
  ;(config.mapshq.extracts as { dir: string, planetSource: string }).dir = join(tempDir, 'out')
  ;(config.mapshq.extracts as { dir: string, planetSource: string }).planetSource = planetFile

  const t1 = await testProject('Extracts Team 1')
  const t2 = await testProject('Extracts Team 2')
  const k1 = await createApiKey({ owner: { type: 'Project', id: t1.projectId }, name: 't1-tiles', kind: 'secret', scopes: ['tiles'] })
  const k2 = await createApiKey({ owner: { type: 'Project', id: t2.projectId }, name: 't2-tiles', kind: 'secret', scopes: ['tiles'] })
  teamKey = k1.plaintext
  otherTeamKey = k2.plaintext
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  ;(config.mapshq.extracts as { dir: string, planetSource: string }).dir = origExtractDir
  ;(config.mapshq.extracts as { dir: string, planetSource: string }).planetSource = origPlanetSource
  rmSync(tempDir, { recursive: true, force: true })
  resetThrottle()
  await flushUsage()
})

describe('regional PMTiles extracts (#171)', () => {
  it('estimates size before cutting and enforces plan zoom limits', async () => {
    const est = estimateExtractSize([5.7, 49.4, 6.6, 50.2], 0, 2)
    expect(est.tileCount).toBeGreaterThanOrEqual(3)
    expect(est.estimatedBytes).toBeGreaterThan(0)

    // Free plan maxzoom is 10 -> requesting z14 must be refused BEFORE any job runs, citing the estimate
    const refused = await http.post('/v1/extracts', {
      body: { region: 'LU', minzoom: 0, maxzoom: 14 },
      headers: { 'X-MapsHQ-Key': teamKey },
    })
    expect(refused.status).toBe(403)
    const body = await refused.json() as { code: string, detail: string }
    expect(body.code).toBe('plan_not_entitled')
    expect(body.detail).toContain('tiles')
    expect(await Extract.count()).toBe(0)
  })

  it('queues, cuts byte-identical PMTiles with attribution, serves via signed URL, isolates teams, and prunes expired files', async () => {
    // 1. Request a custom extract for Luxembourg bbox at z0..2
    const createRes = await http.post('/v1/extracts', {
      body: { bbox: [5.7, 49.4, 6.6, 50.2], minzoom: 0, maxzoom: 2 },
      headers: { 'X-MapsHQ-Key': teamKey },
    })
    expect(createRes.status).toBe(202)
    const created = await createRes.json() as { id: string, status: string, tile_count: number, estimated_bytes: number, download_url: string | null }
    expect(created.status).toBe('queued')
    expect(created.download_url).toBeNull()
    expect(created.tile_count).toBeGreaterThanOrEqual(3)

    // 2. Free plan allows 1 active extract -> second request refused with quota_exceeded and estimate
    const quotaRes = await http.post('/v1/extracts', {
      body: { region: 'LU', minzoom: 0, maxzoom: 2 },
      headers: { 'X-MapsHQ-Key': teamKey },
    })
    expect(quotaRes.status).toBe(429)
    const quotaBody = await quotaRes.json() as { code: string, detail: string }
    expect(quotaBody.code).toBe('quota_exceeded')
    expect(quotaBody.detail).toContain('tiles')

    // 3. Cut the extract via BuildExtractJob worker function
    const row = await Extract.where('public_id', created.id).first()
    expect(row).toBeDefined()
    const cut = await buildExtractById({ extractId: Number(row!.id), sourceLocation: planetFile, planetDate: '2026-12-01' })
    expect(cut.tileCount).toBe(3) // (0,0,0), (1,1,0), (2,2,1) intersect Luxembourg bbox
    expect(cut.bytes).toBeGreaterThan(0)

    // 4. GET /v1/extracts/{id} returns ready + expiring signed download_url; another team gets 404
    const showRes = await http.get(`/v1/extracts/${created.id}`, { headers: { 'X-MapsHQ-Key': teamKey } })
    expect(showRes.status).toBe(200)
    const shown = await showRes.json() as { status: string, download_url: string, bytes: number, planet_date: string }
    expect(shown.status).toBe('ready')
    expect(shown.planet_date).toBe('2026-12-01')
    expect(shown.bytes).toBe(cut.bytes)
    expect(shown.download_url).toContain(`/v1/extracts/${created.id}/download?`)

    const otherShow = await http.get(`/v1/extracts/${created.id}`, { headers: { 'X-MapsHQ-Key': otherTeamKey } })
    expect(otherShow.status).toBe(404)

    // 5. Tampered or expired download signature is rejected with 401
    const badSig = await http.get(`/v1/extracts/${created.id}/download?exp=9999999999&sig=bad`)
    expect(badSig.status).toBe(401)
    const expiredSig = signExtractDownload(created.id, 1000)
    const expiredRes = await http.get(`/v1/extracts/${created.id}/download?exp=1000&sig=${expiredSig}`)
    expect(expiredRes.status).toBe(401)

    // 6. Valid signed download returns 200 with attribution header and byte-identical PMTiles
    const dlUrl = new URL(shown.download_url)
    const dlRes = await http.get(`${dlUrl.pathname}${dlUrl.search}`)
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('content-type')).toBe('application/octet-stream')
    expect(dlRes.headers.get('x-mapshq-attribution')).toContain('OpenStreetMap')

    // Open the cut file with PMTiles and verify EVERY tile is byte-identical to planet!
    const updatedRow = await Extract.where('public_id', created.id).first()
    expect(updatedRow?.storagePath && existsSync(updatedRow.storagePath)).toBe(true)
    const planetSource = new FileSource(planetFile)
    const planetReader = new PMTiles(planetSource)
    const extractBytes = new Uint8Array(readFileSync(updatedRow!.storagePath!))
    const extractReader = new PMTiles(new BytesSource(extractBytes))
    const meta = await extractReader.getMetadata() as Record<string, unknown>
    expect(String(meta.attribution)).toContain('OpenStreetMap')
    expect(meta.planet_date).toBe('2026-12-01')

    try {
      for (const coord of [{ z: 0, x: 0, y: 0 }, { z: 1, x: 1, y: 0 }, { z: 2, x: 2, y: 1 }]) {
        const expected = await planetReader.getTile(coord.z, coord.x, coord.y)
        const actual = await extractReader.getTile(coord.z, coord.x, coord.y)
        expect(actual).toBeDefined()
        expect(Buffer.from(actual!.data)).toEqual(Buffer.from(expected!.data))
      }
    }
    finally {
      await planetSource.close()
    }
    // Outside-bbox tile (2, 0, 3) is NOT present in the Luxembourg extract
    const outside = await extractReader.getTile(2, 0, 3)
    expect(outside).toBeUndefined()

    // 7. Prune expired extracts removes the file from disk and marks the row expired
    const past = new Date(Date.now() - 60_000).toISOString()
    await Extract.where('id', Number(updatedRow!.id)).update({ expiresAt: past })
    const pruned = await pruneExpiredExtracts(new Date())
    expect(pruned.pruned).toBe(1)
    expect(existsSync(updatedRow!.storagePath!)).toBe(false)
    const afterPrune = await Extract.where('id', Number(updatedRow!.id)).first()
    expect(afterPrune?.status).toBe('expired')
  })

  it('serves a pre-built regional archive immediately without queuing a build job', async () => {
    const prebuiltDir = join(config.mapshq.extracts.dir, 'prebuilt')
    mkdirSync(prebuiltDir, { recursive: true })
    writeFileSync(join(prebuiltDir, 'LU-z2.pmtiles'), readFileSync(planetFile))

    const res = await http.post('/v1/extracts', {
      body: { region: 'LU', minzoom: 0, maxzoom: 2 },
      headers: { 'X-MapsHQ-Key': otherTeamKey },
    })
    expect(res.status).toBe(201)
    const body = await res.json() as { status: string, prebuilt: boolean, download_url: string }
    expect(body.status).toBe('ready')
    expect(body.prebuilt).toBe(true)
    expect(body.download_url).toContain('/download?exp=')
  })
})
