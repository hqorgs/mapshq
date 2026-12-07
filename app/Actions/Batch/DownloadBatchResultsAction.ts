import type { TeamAuthRequest } from '@stacksjs/auth'
import { existsSync } from 'node:fs'
import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { getBatchJob } from '../../Search/batch'
import { requireTeamId } from '../../Support/projects'

/**
 * `GET /api/batches/{id}/results`: the NDJSON results of one of the team's
 * finished batch jobs, for a signed-in member (#143). It is the same file
 * `GET /v1/batch/{id}/results` serves to a secret key, so the link in the
 * job's email works without one.
 */
export default new Action({
  name: 'DownloadBatchResultsAction',
  description: 'Download the results of one of the team\'s batch geocoding jobs',
  method: 'GET',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const id = String(request.getParam('id') ?? '')
    const job = await getBatchJob(id, teamId).catch(() => {
      throw new HttpError(404, `Batch job ${id} not found.`)
    })
    if (job.status !== 'completed')
      throw new HttpError(409, `Batch job ${id} is ${job.status}, not completed.`)
    if (!job.result_path || !existsSync(job.result_path))
      throw new HttpError(410, `The results of batch job ${id} have been deleted.`)
    return new Response(Bun.file(job.result_path).stream(), {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson',
        'Content-Disposition': `attachment; filename="${id}.ndjson"`,
        'Cache-Control': 'private, no-store',
      },
    })
  },
})
