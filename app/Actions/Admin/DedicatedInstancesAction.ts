import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import DedicatedInstance from '../../Models/DedicatedInstance'
import { ApiError, invalidParameter, problemResponse } from '../../Support/ApiError'
import { generateDedicatedCloudBoxes, provisionDedicatedInstance, retireDedicatedInstance } from '../../Support/Enterprise/instances'

/**
 * Staff admin management of dedicated single-customer instances (#198):
 * `GET/POST /api/admin/instances`, `DELETE /api/admin/instances/{id}`.
 */
export default new Action({
  name: 'DedicatedInstancesAction',
  description: 'List, provision, and retire dedicated single-customer MapsHQ instances',
  method: 'GET',

  async handle(request) {
    try {
      const method = request.method.toUpperCase()
      const id = String(request.getParam?.('id') ?? '').trim()

      if (method === 'GET') {
        const [rows, cloudBoxes] = await Promise.all([
          DedicatedInstance.all(),
          generateDedicatedCloudBoxes(),
        ])
        return new Response(JSON.stringify({ data: rows, cloud_definitions: cloudBoxes }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (method === 'POST') {
        const body = await request.json() as Record<string, unknown>
        const teamId = Number(body.team_id)
        const hostname = String(body.hostname ?? '').trim().toLowerCase()
        if (!Number.isInteger(teamId) || teamId <= 0)
          throw invalidParameter('team_id', 'team_id must be a positive integer')
        if (!hostname || !hostname.endsWith('.mapshq.org'))
          throw invalidParameter('hostname', 'hostname must be under *.mapshq.org')
        const created = await provisionDedicatedInstance({
          teamId,
          region: String(body.region ?? 'us-east-1'),
          instanceType: String(body.instance_type ?? 'm7g.xlarge'),
          hostname,
          release: typeof body.release === 'string' ? body.release : undefined,
          pinned: Boolean(body.pinned),
        })
        return new Response(JSON.stringify(created), {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (method === 'DELETE' && id) {
        const res = await retireDedicatedInstance(id)
        if (!res.retired) throw new ApiError('not_found', `Instance ${id} not found`)
        return new Response(JSON.stringify(res), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      throw new ApiError('invalid_parameter', `Unsupported method ${method}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
