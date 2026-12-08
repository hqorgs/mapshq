import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { apiKeyHasScopes } from '@stacksjs/auth'
import { getTraceId } from '@stacksjs/router'
import { runDatasetImport } from '../../Jobs/ImportDatasetJob'
import Dataset from '../../Models/Dataset'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `POST /v1/datasets/{id}/import` (#181): bulk import GeoJSON FeatureCollection or NDJSON.
 */
export default new Action({
  name: 'ImportDatasetAction',
  description: 'Bulk import GeoJSON FeatureCollection or NDJSON features into a dataset',
  method: 'POST',

  responses: {
    200: { description: 'Import summary `{ imported, skipped, total_bytes, errors }`' },
    ...problemResponses('invalid_parameter', 'scope_not_allowed', 'not_found', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')
      if (!apiKeyHasScopes(maps.key, ['datasets:write']))
        throw new ApiError('scope_not_allowed', 'Importing dataset features requires the datasets:write scope')

      const datasetPublicId = String(request.getParam?.('id') ?? '').trim()
      const dataset = await Dataset.where('public_id', datasetPublicId).first()
      if (!dataset || Number((dataset as { project_id?: number }).project_id) !== maps.projectId)
        throw new ApiError('not_found', `Dataset ${datasetPublicId} not found`)

      const reqAny = request as unknown as { _rawBody?: string, text?: () => Promise<string>, json?: () => Promise<unknown> }
      let rawContent = ''
      if (typeof reqAny._rawBody === 'string') {
        rawContent = reqAny._rawBody
      }
      else if (typeof reqAny.text === 'function') {
        rawContent = await reqAny.text()
      }
      else if (typeof reqAny.json === 'function') {
        rawContent = JSON.stringify(await reqAny.json())
      }

      if (!rawContent.trim())
        throw new ApiError('unprocessable', 'Import body must not be empty')

      const result = await runDatasetImport({
        datasetId: Number(dataset.id),
        teamId: maps.teamId,
        rawContent,
        maxFeatures: maps.entitlements.datasetFeatures,
        maxBytes: maps.entitlements.datasetBytes,
      })

      return new Response(JSON.stringify({
        dataset_id: dataset.publicId,
        imported: result.imported,
        skipped: result.skipped,
        total_bytes: result.totalBytes,
        errors: result.errors,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
