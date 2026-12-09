import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import type { Bbox } from '../../Tiles/extracts'
import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import BuildExtractJob from '../../Jobs/BuildExtractJob'
import Extract from '../../Models/Extract'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'
import { estimateExtractSize, extractDownloadUrl, prebuiltRegionPath, REGION_EXTRACT_BBOXES } from '../../Tiles/extracts'

function parseBbox(raw: unknown): Bbox {
  if (!Array.isArray(raw) || raw.length !== 4)
    throw invalidParameter('bbox', 'bbox must be [west, south, east, north]')
  const nums = raw.map(v => Number(v))
  if (nums.some(n => !Number.isFinite(n)))
    throw invalidParameter('bbox', 'bbox coordinates must be finite numbers')
  const [west, south, east, north] = nums as Bbox
  if (west < -180 || east > 180 || west >= east)
    throw invalidParameter('bbox', 'bbox longitude must satisfy -180 <= west < east <= 180')
  if (south < -85.0511 || north > 85.0511 || south >= north)
    throw invalidParameter('bbox', 'bbox latitude must satisfy -85.0511 <= south < north <= 85.0511')
  return [west, south, east, north]
}

/**
 * `POST /v1/extracts` (#171): request a downloadable regional PMTiles basemap extract.
 *
 * Computes tile count and size estimate BEFORE any build job runs, enforces plan
 * quotas (`extracts`, `extractMaxZoom`) and tile caps, immediately serves a
 * pre-built regional archive when available, or queues `BuildExtractJob`.
 */
export default new Action({
  name: 'CreateExtractAction',
  description: 'Request a regional PMTiles basemap extract',
  method: 'POST',

  responses: {
    201: { description: 'Pre-built regional extract ready immediately' },
    202: { description: 'Custom extract accepted and queued for cutting' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'quota_exceeded', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      let body: Record<string, unknown>
      try {
        const parsed = await request.json()
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new ApiError('unprocessable', 'Request body must be a JSON object')
        body = parsed as Record<string, unknown>
      }
      catch (err) {
        if (err instanceof ApiError) throw err
        throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
      }

      const region = typeof body.region === 'string' && body.region.trim()
        ? body.region.trim().toUpperCase()
        : undefined
      let bbox: Bbox
      if (region) {
        const known = REGION_EXTRACT_BBOXES[region]
        if (!known)
          throw invalidParameter('region', `Unknown region "${region}". Supported: ${Object.keys(REGION_EXTRACT_BBOXES).join(', ')}`)
        bbox = known
      }
      else if (body.bbox !== undefined) {
        bbox = parseBbox(body.bbox)
      }
      else {
        throw invalidParameter('bbox', 'Provide either region (ISO country code) or bbox ([west, south, east, north])')
      }

      const minZoom = body.minzoom !== undefined ? Number(body.minzoom) : 0
      const maxZoom = body.maxzoom !== undefined ? Number(body.maxzoom) : Math.min(12, maps.entitlements.extractMaxZoom)
      if (!Number.isInteger(minZoom) || minZoom < 0 || minZoom > 15)
        throw invalidParameter('minzoom', 'minzoom must be an integer between 0 and 15')
      if (!Number.isInteger(maxZoom) || maxZoom < minZoom || maxZoom > 15)
        throw invalidParameter('maxzoom', 'maxzoom must be an integer between minzoom and 15')

      // Estimate BEFORE creating any job or touching the source archive.
      const estimate = estimateExtractSize(bbox, minZoom, maxZoom)
      const ent = maps.entitlements

      if (ent.extracts !== null && ent.extracts <= 0) {
        throw new ApiError(
          'plan_not_entitled',
          `The ${ent.plan} plan does not include regional PMTiles extracts (estimated ${estimate.tileCount} tiles, ~${estimate.estimatedBytes} bytes)`,
          { upgradeUrl: upgradeUrl() },
        )
      }

      if (maxZoom > ent.extractMaxZoom) {
        throw new ApiError(
          'plan_not_entitled',
          `Requested maxzoom ${maxZoom} exceeds the ${ent.plan} plan limit of z${ent.extractMaxZoom} (estimated ${estimate.tileCount} tiles, ~${estimate.estimatedBytes} bytes)`,
          { param: 'maxzoom', upgradeUrl: upgradeUrl() },
        )
      }

      const maxTiles = Number(config.mapshq.extracts.maxTiles || 250_000)
      if (estimate.tileCount > maxTiles) {
        throw new ApiError(
          'unprocessable',
          `Requested area covers ${estimate.tileCount} tiles (~${estimate.estimatedBytes} bytes), exceeding the ${maxTiles}-tile extract cap. Reduce bbox or maxzoom.`,
          { param: 'bbox' },
        )
      }

      if (ent.extracts !== null) {
        const existing = await Extract.where('team_id', maps.teamId).get()
        const activeCount = existing.filter(r => r.status === 'queued' || r.status === 'running' || r.status === 'ready').length
        if (activeCount >= ent.extracts) {
          throw new ApiError(
            'quota_exceeded',
            `The ${ent.plan} plan allows ${ent.extracts} active extracts (requested extract estimated at ${estimate.tileCount} tiles, ~${estimate.estimatedBytes} bytes)`,
            { upgradeUrl: upgradeUrl() },
          )
        }
      }

      const publicId = `ext_${randomBytes(10).toString('hex')}`
      const expiresAt = new Date(Date.now() + Number(config.mapshq.extracts.retentionDays || 7) * 86_400_000).toISOString()

      // Serve pre-built regional extract immediately if present.
      const prebuiltFile = region && minZoom === 0 ? prebuiltRegionPath(region, maxZoom) : null
      if (prebuiltFile) {
        const size = statSync(prebuiltFile).size
        const row = await Extract.create({
          publicId,
          teamId: maps.teamId,
          project_id: maps.projectId,
          region,
          bbox: JSON.stringify(bbox),
          minZoom,
          maxZoom,
          status: 'ready',
          estimatedBytes: estimate.estimatedBytes,
          actualBytes: size,
          tileCount: estimate.tileCount,
          storagePath: prebuiltFile,
          planetDate: new Date().toISOString().slice(0, 10),
          expiresAt,
          prebuilt: true,
        })
        return new Response(JSON.stringify({
          id: row.publicId,
          status: 'ready',
          region: region ?? null,
          bbox,
          minzoom: minZoom,
          maxzoom: maxZoom,
          tile_count: estimate.tileCount,
          estimated_bytes: estimate.estimatedBytes,
          bytes: size,
          prebuilt: true,
          expires_at: expiresAt,
          download_url: extractDownloadUrl(row.publicId, expiresAt),
        }), {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      const row = await Extract.create({
        publicId,
        teamId: maps.teamId,
        project_id: maps.projectId,
        region,
        bbox: JSON.stringify(bbox),
        minZoom,
        maxZoom,
        status: 'queued',
        estimatedBytes: estimate.estimatedBytes,
        actualBytes: 0,
        tileCount: estimate.tileCount,
        expiresAt,
        prebuilt: false,
      })

      // Dispatch background job when queue driver is configured; tests can also call buildExtractById directly.
      if (config.mapshq.extracts.planetSource && config.queue?.default && config.queue.default !== 'sync') {
        try {
          await BuildExtractJob.dispatch({ extractId: Number(row.id) })
        }
        catch {
          // Queue unavailable in local/test mode: leave row queued for worker or explicit build.
        }
      }

      return await commitIdempotentResponse(request, new Response(JSON.stringify({
        id: row.publicId,
        status: 'queued',
        region: region ?? null,
        bbox,
        minzoom: minZoom,
        maxzoom: maxZoom,
        tile_count: estimate.tileCount,
        estimated_bytes: estimate.estimatedBytes,
        bytes: null,
        prebuilt: false,
        expires_at: expiresAt,
        download_url: null,
      }), {
        status: 202,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }))
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
