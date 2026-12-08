import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { pruneExpiredExports } from '../../app/Jobs/PruneExportsJob'
import { pruneExpiredGeofenceStates } from '../../app/Jobs/PruneGeofenceStateJob'
import Boundary from '../../app/Models/Boundary'
import Export from '../../app/Models/Export'
import GeofenceState from '../../app/Models/GeofenceState'
import Tileset from '../../app/Models/Tileset'
import { signExportDownload } from '../../app/Support/Exports/signing'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let tempDir: string
let origTilesetsDir: string
let origExportsDir: string
let team1Id: number
let project1Key: string
let project2Key: string
let proTeamKey: string

beforeAll(async () => {
  await freshBillingState('data-platform-test')
  tempDir = mkdtempSync(join(tmpdir(), 'mapshq-m11-'))
  origTilesetsDir = config.mapshq.tilesets.dir
  origExportsDir = config.mapshq.exports.dir
  ;(config.mapshq.tilesets as { dir: string }).dir = join(tempDir, 'tilesets')
  ;(config.mapshq.exports as { dir: string }).dir = join(tempDir, 'exports')

  const p1 = await testProject('Data Platform Team 1')
  const p2 = await testProject('Data Platform Team 2')
  const pPro = await testProject('Data Platform Pro Team')
  team1Id = p1.teamId

  // Give pPro an active Pro subscription so Boundaries product (#184) entitlement is granted
  await db.insertInto('subscriptions').values({
    type: 'default',
    plan: 'mapshq_pro_monthly',
    provider_id: 'sub_pro_m11_test',
    provider_status: 'active',
    unit_price: 2900,
    provider_type: 'stripe',
    owner_type: 'team',
    owner_id: String(pPro.teamId),
  } as never).execute()

  const k1 = await createApiKey({
    owner: { type: 'Project', id: p1.projectId },
    name: 'p1-all',
    kind: 'secret',
    scopes: ['geocode', 'tiles', 'datasets', 'datasets:write', 'usage:read'],
  })
  const k2 = await createApiKey({
    owner: { type: 'Project', id: p2.projectId },
    name: 'p2-all',
    kind: 'secret',
    scopes: ['geocode', 'tiles', 'datasets', 'datasets:write', 'usage:read'],
  })
  const kPro = await createApiKey({
    owner: { type: 'Project', id: pPro.projectId },
    name: 'pro-all',
    kind: 'secret',
    scopes: ['geocode', 'tiles', 'datasets', 'datasets:write', 'usage:read'],
  })
  project1Key = k1.plaintext
  project2Key = k2.plaintext
  proTeamKey = kPro.plaintext
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  ;(config.mapshq.tilesets as { dir: string }).dir = origTilesetsDir
  ;(config.mapshq.exports as { dir: string }).dir = origExportsDir
  rmSync(tempDir, { recursive: true, force: true })
  resetThrottle()
  await flushUsage()
})

describe('Milestone 11 Data Platform (#181–#185)', () => {
  it('Datasets API (#181) & Tileset Uploads (#182): CRUD, validation, bbox query, isolation, bulk import, PMTiles build & MVT serving', async () => {
    // 1. Create Dataset
    const dsRes = await http.post('/v1/datasets', {
      body: { name: 'Store Locations', description: 'EU retail stores' },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(dsRes.status).toBe(201)
    const ds = await dsRes.json() as { id: string, name: string }
    expect(ds.id).toMatch(/^ds_/)

    // Other project cannot read dataset
    const isoRes = await http.get(`/v1/datasets/${ds.id}`, { headers: { 'X-MapsHQ-Key': project2Key } })
    expect(isoRes.status).toBe(404)

    // 2. Invalid GeoJSON rejected with field-level param
    const badGeom = await http.post(`/v1/datasets/${ds.id}/features`, {
      body: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }, properties: {} },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(badGeom.status).toBe(400)
    const badBody = await badGeom.json() as { param: string }
    expect(badBody.param).toContain('geometry')

    // 3. Create, read, update, and bbox-query features
    const f1Res = await http.post(`/v1/datasets/${ds.id}/features`, {
      body: {
        id: 'store-berlin',
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [13.405, 52.52] },
        properties: { name: 'Berlin Flagship' },
      },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(f1Res.status).toBe(201)

    const f2Res = await http.post(`/v1/datasets/${ds.id}/features`, {
      body: {
        id: 'store-ny',
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-74.006, 40.7128] },
        properties: { name: 'NYC Flagship' },
      },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(f2Res.status).toBe(201)

    // Update Berlin feature
    const updRes = await http.put(`/v1/datasets/${ds.id}/features/store-berlin`, {
      body: {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [13.405, 52.52] },
        properties: { name: 'Berlin Central' },
      },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(updRes.status).toBe(200)
    expect(((await updRes.json()) as { properties: { name: string } }).properties.name).toBe('Berlin Central')

    // Bbox query covering Europe returns only Berlin store
    const bboxRes = await http.get(`/v1/datasets/${ds.id}/features?bbox=5,45,20,56`, {
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(bboxRes.status).toBe(200)
    const fc = await bboxRes.json() as { features: Array<{ id: string }> }
    expect(fc.features.map(f => f.id)).toEqual(['store-berlin'])

    // Bulk import NDJSON
    const ndjson = [
      JSON.stringify({ id: 'store-paris', type: 'Feature', geometry: { type: 'Point', coordinates: [2.3522, 48.8566] }, properties: { city: 'Paris' } }),
      JSON.stringify({ id: 'store-london', type: 'Feature', geometry: { type: 'Point', coordinates: [-0.1276, 51.5072] }, properties: { city: 'London' } }),
    ].join('\n')
    const impRes = await http.post(`/v1/datasets/${ds.id}/import`, {
      body: ndjson,
      headers: { 'X-MapsHQ-Key': project1Key, 'Content-Type': 'application/x-ndjson' },
    })
    expect(impRes.status).toBe(200)
    const imp = await impRes.json() as { imported: number, skipped: number }
    expect(imp.imported).toBe(2)
    expect(imp.skipped).toBe(0)

    // 4. Dataset export + ?near= proximity search (#181)
    const nearRes = await http.get(`/v1/datasets/${ds.id}/features?near=52.52,13.405&radius=5000`, {
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(nearRes.status).toBe(200)
    const nearBody = await nearRes.json() as { features: Array<{ id: string, distance_meters?: number }> }
    expect(nearBody.features.length).toBeGreaterThanOrEqual(1)
    expect(typeof nearBody.features[0]!.distance_meters).toBe('number')

    const exportRes = await http.get(`/v1/datasets/${ds.id}/export`, {
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(exportRes.status).toBe(200)
    expect(exportRes.headers.get('content-type')).toContain('application/geo+json')
    expect(exportRes.headers.get('content-disposition')).toContain('.geojson')
    const exported = await exportRes.json() as { type: string, features: unknown[] }
    expect(exported.type).toBe('FeatureCollection')
    expect(exported.features.length).toBeGreaterThanOrEqual(2)

    // 5. Tilesets (#182): build PMTiles archive from Dataset, fetch TileJSON & MVT tile, rebuild to v2, delete archive
    resetThrottle()
    const tsRes = await http.post('/v1/tilesets', {
      body: { dataset_id: ds.id, name: 'Stores Vector Tiles', minzoom: 0, maxzoom: 2 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(tsRes.status).toBe(201)
    const ts = await tsRes.json() as { id: string, status: string, version: number, tile_count: number, checksum: string, tilejson_url: string }
    expect(ts.status).toBe('ready')
    expect(ts.version).toBe(1)
    expect(ts.tile_count).toBeGreaterThan(0)
    expect(ts.checksum).toHaveLength(64)

    const tjRes = await http.get(`/v1/tilesets/${ts.id}/tiles.json`, { headers: { 'X-MapsHQ-Key': project1Key } })
    expect(tjRes.status).toBe(200)
    const tj = await tjRes.json() as { tilejson: string, tiles: string[] }
    expect(tj.tilejson).toBe('3.0.0')
    expect(tj.tiles[0]).toContain(`/v1/tilesets/${ts.id}/v1/{z}/{x}/{y}.mvt`)

    const mvtRes = await http.get(`/v1/tilesets/${ts.id}/v1/0/0/0.mvt`, { headers: { 'X-MapsHQ-Key': project1Key } })
    expect(mvtRes.status).toBe(200)
    expect(mvtRes.headers.get('content-type')).toBe('application/vnd.mapbox-vector-tile')

    // Rebuild bumps version to 2
    const rebuildRes = await http.post('/v1/tilesets', {
      body: { dataset_id: ds.id, tileset_id: ts.id, minzoom: 0, maxzoom: 2 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(rebuildRes.status).toBe(200)
    expect(((await rebuildRes.json()) as { version: number }).version).toBe(2)

    const tsRow = await Tileset.where('public_id', ts.id).first()
    const archivePath = tsRow!.storagePath!
    expect(existsSync(archivePath)).toBe(true)

    const delTs = await http.delete(`/v1/tilesets/${ts.id}`, { headers: { 'X-MapsHQ-Key': project1Key } })
    expect(delTs.status).toBe(204)
    expect(existsSync(archivePath)).toBe(false)
  })

  it('Geofencing (#183): emits single enter/exit on crossing, debounces boundary jitter with dwell time, and prunes expired state', async () => {
    // Instant polygon fence (dwell_seconds = 0)
    const polyRes = await http.post('/v1/geofences', {
      body: {
        name: 'Warehouse Zone',
        kind: 'polygon',
        dwell_seconds: 0,
        geometry: {
          type: 'Polygon',
          coordinates: [[[13.39, 52.51], [13.42, 52.51], [13.42, 52.53], [13.39, 52.53], [13.39, 52.51]]],
        },
        metadata: { zone: 'A' },
      },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(polyRes.status).toBe(201)
    const poly = await polyRes.json() as { id: string }

    // Dwell-debounced circle fence (dwell_seconds = 60)
    const circRes = await http.post('/v1/geofences', {
      body: {
        name: 'Dock Gate',
        kind: 'circle',
        center: [13.50, 52.52],
        radius_meters: 200,
        dwell_seconds: 60,
      },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(circRes.status).toBe(201)
    const circ = await circRes.json() as { id: string }

    const t0 = Date.parse('2026-12-07T10:00:00Z')
    // Outside -> no event
    const e1 = await http.post('/v1/geofences/evaluate', {
      body: { subject: 'truck-42', lat: 52.50, lng: 13.38, timestamp: t0 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(((await e1.json()) as { events: unknown[] }).events).toHaveLength(0)

    // Enter polygon -> exactly 1 geofence.entered
    const e2 = await http.post('/v1/geofences/evaluate', {
      body: { subject: 'truck-42', lat: 52.52, lng: 13.405, timestamp: t0 + 10_000 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    const b2 = await e2.json() as { inside: string[], events: Array<{ type: string, geofence_id: string }> }
    expect(b2.inside).toContain(poly.id)
    expect(b2.events).toHaveLength(1)
    expect(b2.events[0]!.type).toBe('geofence.entered')

    // Still inside -> 0 events
    const e3 = await http.post('/v1/geofences/evaluate', {
      body: { subject: 'truck-42', lat: 52.521, lng: 13.406, timestamp: t0 + 20_000 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(((await e3.json()) as { events: unknown[] }).events).toHaveLength(0)

    // Exit polygon -> exactly 1 geofence.exited
    const e4 = await http.post('/v1/geofences/evaluate', {
      body: { subject: 'truck-42', lat: 52.50, lng: 13.38, timestamp: t0 + 30_000 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    const b4 = await e4.json() as { events: Array<{ type: string }> }
    expect(b4.events).toHaveLength(1)
    expect(b4.events[0]!.type).toBe('geofence.exited')

    // Jitter on dwell-debounced circle fence (in at t+40s, out at t+50s, in at t+55s -> 0 events!)
    const j1 = await http.post('/v1/geofences/evaluate', {
      body: { subject: 'truck-42', lat: 52.52, lng: 13.50, timestamp: t0 + 40_000 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(((await j1.json()) as { events: unknown[] }).events).toHaveLength(0)

    const j2 = await http.post('/v1/geofences/evaluate', {
      body: { subject: 'truck-42', lat: 52.55, lng: 13.55, timestamp: t0 + 50_000 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(((await j2.json()) as { events: unknown[] }).events).toHaveLength(0)

    // Confirmed dwell >= 60s inside circle -> fires geofence.entered!
    await http.post('/v1/geofences/evaluate', {
      body: { subject: 'truck-42', lat: 52.52, lng: 13.50, timestamp: t0 + 100_000 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    const jConfirmed = await http.post('/v1/geofences/evaluate', {
      body: { subject: 'truck-42', lat: 52.52, lng: 13.50, timestamp: t0 + 165_000 },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    const jcBody = await jConfirmed.json() as { events: Array<{ type: string, geofence_id: string }> }
    expect(jcBody.events).toHaveLength(1)
    expect(jcBody.events[0]!.type).toBe('geofence.entered')
    expect(jcBody.events[0]!.geofence_id).toBe(circ.id)

    // Inspect single geofence and subject states (#183)
    resetThrottle()
    const showGf = await http.get(`/v1/geofences/${circ.id}`, { headers: { 'X-MapsHQ-Key': project1Key } })
    expect(showGf.status).toBe(200)
    expect(((await showGf.json()) as { id: string }).id).toBe(circ.id)

    const statesRes = await http.get(`/v1/geofences/${circ.id}/states`, { headers: { 'X-MapsHQ-Key': project1Key } })
    expect(statesRes.status).toBe(200)
    const statesBody = await statesRes.json() as { data: Array<{ subject_id: string, inside: boolean }> }
    expect(statesBody.data.some(s => s.subject_id === 'truck-42' && s.inside === true)).toBe(true)

    // Retention pruning deletes states older than 30 days
    const oldIso = new Date(Date.now() - 45 * 86_400_000).toISOString()
    const states = await GeofenceState.all()
    for (const s of states)
      await GeofenceState.where('id', s.id).update({ lastSeenAt: oldIso })
    const pruned = await pruneExpiredGeofenceStates(new Date())
    expect(pruned.pruned).toBeGreaterThanOrEqual(2)
  })

  it('Boundaries Product (#184): gates by plan entitlement and serves metadata and GeoJSON with stable IDs', async () => {
    await Boundary.create({
      boundaryId: 'mhq:bnd:de-be',
      level: 'region',
      name: 'Berlin',
      isoCode: 'DE-BE',
      parentId: 'mhq:bnd:de',
      country: 'DE',
      sourceSlug: 'overture-divisions',
      licenseName: 'CDLA-Permissive-2.0',
      minLng: 13.09,
      minLat: 52.34,
      maxLng: 13.76,
      maxLat: 52.67,
      geometry: JSON.stringify({
        type: 'Polygon',
        coordinates: [[[13.09, 52.34], [13.76, 52.34], [13.76, 52.67], [13.09, 52.67], [13.09, 52.34]]],
      }),
    })

    // Free plan team is refused with 403 plan_not_entitled
    const freeRes = await http.get('/v1/boundaries/mhq:bnd:de-be', { headers: { 'X-MapsHQ-Key': project1Key } })
    expect(freeRes.status).toBe(403)
    expect(((await freeRes.json()) as { code: string }).code).toBe('plan_not_entitled')

    // Pro plan team gets metadata + GeoJSON Feature
    const metaRes = await http.get('/v1/boundaries/mhq:bnd:de-be', { headers: { 'X-MapsHQ-Key': proTeamKey } })
    expect(metaRes.status).toBe(200)
    const meta = await metaRes.json() as { id: string, name: string, iso_code: string, country: string }
    expect(meta.id).toBe('mhq:bnd:de-be')
    expect(meta.iso_code).toBe('DE-BE')

    const gjRes = await http.get('/v1/boundaries/mhq:bnd:de-be/geojson', { headers: { 'X-MapsHQ-Key': proTeamKey } })
    expect(gjRes.status).toBe(200)
    expect(gjRes.headers.get('content-type')).toBe('application/geo+json')
    const gj = await gjRes.json() as { type: string, id: string, geometry: { type: string } }
    expect(gj.type).toBe('Feature')
    expect(gj.id).toBe('mhq:bnd:de-be')
    expect(gj.geometry.type).toBe('Polygon')
  })

  it('Data Exports (#185): streams usage CSV/JSON matching daily totals, isolates projects, enforces signed URL TTL, and prunes expired files', async () => {
    await db.insertInto('usage_daily').values({
      team_id: team1Id,
      project_id: 1,
      api_key_id: 1,
      meter: 'geocode_requests',
      day: '2026-12-05',
      source: 'api',
      count: 42,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as never).execute()

    const expRes = await http.post('/v1/exports', {
      body: { type: 'usage_by_day', format: 'csv', month: '2026-12' },
      headers: { 'X-MapsHQ-Key': project1Key },
    })
    expect(expRes.status).toBe(201)
    const exp = await expRes.json() as { id: string, status: string, row_count: number, download_url: string }
    expect(exp.status).toBe('ready')
    expect(exp.row_count).toBeGreaterThanOrEqual(1)
    expect(exp.download_url).toContain(`/v1/exports/${exp.id}/download?`)

    // Project 2 cannot inspect project 1's export
    const isoExp = await http.get(`/v1/exports/${exp.id}`, { headers: { 'X-MapsHQ-Key': project2Key } })
    expect(isoExp.status).toBe(404)

    // Expired signature rejected
    const expiredSig = signExportDownload(exp.id, 1000)
    const badDl = await http.get(`/v1/exports/${exp.id}/download?exp=1000&sig=${expiredSig}`)
    expect(badDl.status).toBe(401)

    // Valid signed download returns CSV matching usage total (42)
    const dlUrl = new URL(exp.download_url)
    const dlRes = await http.get(`${dlUrl.pathname}${dlUrl.search}`)
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('content-type')).toContain('text/csv')
    const csvText = await dlRes.text()
    expect(csvText).toContain('day,meter,count')
    expect(csvText).toContain('2026-12-05,geocode_requests,42')

    // Expiry purge deletes file from disk
    const row = await Export.where('public_id', exp.id).first()
    const filePath = row!.storagePath!
    expect(existsSync(filePath)).toBe(true)
    await Export.where('id', row!.id).update({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
    const pruned = await pruneExpiredExports(new Date())
    expect(pruned.pruned).toBe(1)
    expect(existsSync(filePath)).toBe(false)
  })
})
