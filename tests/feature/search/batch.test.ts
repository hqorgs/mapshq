import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { configureWebhooks, createWebhookEndpoint, findWebhookDelivery, resetWebhooks } from '@stacksjs/notifications/webhooks'
import { invalidateEntitlements } from '@stacksjs/payments'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { resolvePolicy } from '@stacksjs/hq/meter'
import { admitUnit, flushUsage, resetUsageMeters, usageCounter } from '../../../app/Billing/meter'
import { cancelBatchJob, completeResultLines, failBatchJob, runBatchJob } from '../../../app/Search/batch'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { teamOwner } from '../../../app/Webhooks/customer'
import { featureProject, testProject } from '../../fixtures/keys'
import { activateSampleRelease } from '../../fixtures/release'

/**
 * Batch geocoding (#142, #143): every row admitted before the job is
 * accepted, all or none; a job that stops gives back the rows it never ran;
 * a worker that dies resumes where the result file ends; completion and
 * failure reach the team's signed webhook endpoints. The test queue runs a
 * job as it is dispatched (QUEUE_DRIVER sync).
 */

type Plan = { key: string, limits: Record<string, number | null> }
const freePlan = (): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === 'free')!

interface Job { id: string, status: string, rows: number, processed: number, result_url: string | null }

async function batchKey(projectId: number): Promise<string> {
  return (await createApiKey({ owner: { type: 'Project', id: projectId }, name: `Batch ${projectId}`, kind: 'secret', scopes: ['batch'] })).plaintext
}

function submit(key: string, rows: unknown[]): Promise<Response> {
  return http.post('/v1/batch', { headers: { 'X-MapsHQ-Key': key }, body: { rows } })
}

const rowsOf = (n: number, q = 'Pennsylvania Ave NW, Washington'): Array<{ q: string }> => Array.from({ length: n }, () => ({ q }))

async function batchRow(publicId: string): Promise<Record<string, any>> {
  return await db.selectFrom('geocode_batches').where('public_id', '=', publicId).selectAll().executeTakeFirstOrThrow() as Record<string, any>
}

describe('batch geocoding (#142, #143)', () => {
  let freeRequests: number | null = null
  let restoreRelease: () => Promise<void> = async () => {}
  const queued: string[] = []

  beforeAll(async () => {
    await refreshDatabase()
    resetUsageMeters()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    restoreRelease = await activateSampleRelease(index, 'batch-sample')
    await bootAppListeners({ base: process.cwd() })
    freeRequests = freePlan().limits.requests ?? null
  }, 60_000)

  beforeEach(() => {
    queued.length = 0
    configureWebhooks({ enqueue: async (id) => { queued.push(id) }, outbound: { allowPrivate: true, allowHttp: true } })
  })

  afterAll(async () => {
    freePlan().limits.requests = freeRequests
    invalidateEntitlements()
    resetWebhooks()
    await restoreRelease()
  })

  it('counts exactly one unit per row, and reports completion to the team\'s endpoints, signed', async () => {
    const { teamId, projectId } = await featureProject()
    const key = await batchKey(projectId)
    await createWebhookEndpoint(teamOwner(teamId), { url: 'http://127.0.0.1:9/batches', events: ['batch.completed'] })
    await flushUsage()
    const before = await usageCounter.read(teamId, 'requests')

    const res = await submit(key, rowsOf(3))
    expect(res.status).toBe(202)
    const job = await res.json() as Job
    await flushUsage()
    expect(await usageCounter.read(teamId, 'requests')).toBe(before + 3)

    const status = await (await http.get(`/v1/batch/${job.id}`, { headers: { 'X-MapsHQ-Key': key } })).json() as Job
    expect(status).toMatchObject({ status: 'completed', rows: 3, processed: 3 })
    // The input file goes once the job is done; the results stay until pruned.
    const row = await batchRow(job.id)
    expect(existsSync(row.input_path)).toBe(false)
    expect(completeResultLines(row.result_path)).toBe(3)

    // Listeners run after the event; give them a moment to queue the delivery.
    for (let i = 0; i < 100 && queued.length === 0; i++)
      await Bun.sleep(10)
    expect(queued).toHaveLength(1)
    const delivery = await findWebhookDelivery(queued[0]!)
    expect(delivery!.event).toBe('batch.completed')
    expect(JSON.parse(delivery!.payload)).toMatchObject({
      type: 'batch.completed',
      data: { api_version: 'v1', team_id: teamId, id: job.id, status: 'completed', rows: 3, processed: 3, result_url: `/v1/batch/${job.id}/results` },
    })
  })

  it('admits a Free batch that exactly fits what is left, and refuses one that does not without counting anything', async () => {
    freePlan().limits.requests = 5
    invalidateEntitlements()
    const { teamId, projectId } = await testProject('Batch Free Fit')
    const key = await batchKey(projectId)

    const tooBig = await submit(key, rowsOf(6))
    expect(tooBig.status).toBe(429)
    expect(await tooBig.json()).toMatchObject({ code: 'quota_exceeded' })
    await flushUsage()
    expect(await usageCounter.read(teamId, 'requests')).toBe(0)

    const fits = await submit(key, rowsOf(5))
    expect(fits.status).toBe(202)
    await flushUsage()
    expect(await usageCounter.read(teamId, 'requests')).toBe(5)

    const oneMore = await submit(key, rowsOf(1))
    expect(oneMore.status).toBe(429)
    await flushUsage()
    expect(await usageCounter.read(teamId, 'requests')).toBe(5)
    freePlan().limits.requests = freeRequests
    invalidateEntitlements()
  })

  it('refuses a field longer than q may be, a bad country, and a team past its active jobs', async () => {
    const { teamId, projectId } = await testProject('Batch Limits', { plan: 'mapshq_business_monthly' })
    const key = await batchKey(projectId)
    expect((await submit(key, [{ q: 'x'.repeat(201) }])).status).toBe(422)
    expect((await submit(key, [{ line: '1 Main St', country: 'USA' }])).status).toBe(422)

    const stamp = new Date().toISOString()
    for (let i = 0; i < Number(config.mapshq.batch.maxActivePerTeam); i++) {
      await db.insertInto('geocode_batches').values({
        public_id: `batch_${String(i).padStart(32, 'a')}`,
        team_id: teamId,
        project_id: projectId,
        api_key_id: 1,
        status: 'running',
        rows: 1,
        input_path: '/nonexistent',
        result_path: '/nonexistent',
        created_at: stamp,
        updated_at: stamp,
      } as never).execute()
    }
    await flushUsage()
    const before = await usageCounter.read(teamId, 'requests')
    const busy = await submit(key, rowsOf(1))
    expect(busy.status).toBe(429)
    expect(await busy.json()).toMatchObject({ code: 'rate_limited' })
    await flushUsage()
    expect(await usageCounter.read(teamId, 'requests')).toBe(before)
  })

  it('resumes after the last complete result line, cutting off a partial one', async () => {
    const { projectId } = await featureProject()
    const key = await batchKey(projectId)
    const job = await (await submit(key, rowsOf(4))).json() as Job
    const row = await batchRow(job.id)
    const lines = readFileSync(row.result_path, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(4)

    // As if the worker died after writing two rows and part of the third.
    writeFileSync(row.result_path, `${lines.slice(0, 2).join('\n')}\n`)
    appendFileSync(row.result_path, lines[2]!.slice(0, 10))
    writeFileSync(row.input_path, `${rowsOf(4).map(r => JSON.stringify(r)).join('\n')}\n`)
    await db.updateTable('geocode_batches').set({ status: 'running', processed: 2 } as never).where('id', '=', row.id).execute()

    await runBatchJob(job.id)
    const resumed = readFileSync(row.result_path, 'utf8').trim().split('\n').map(l => JSON.parse(l) as { row: number })
    expect(resumed.map(r => r.row)).toEqual([0, 1, 2, 3])
    expect(await batchRow(job.id)).toMatchObject({ status: 'completed', processed: 4 })
  })

  it('gives back the rows a failed job never ran, and tells the team', async () => {
    const { teamId, projectId } = await testProject('Batch Failure', { plan: 'mapshq_business_monthly' })
    await createWebhookEndpoint(teamOwner(teamId), { url: 'http://127.0.0.1:9/failed', events: ['batch.failed'] })
    await flushUsage()
    const before = await usageCounter.read(teamId, 'requests')
    // A job of 10 rows that wrote 4 before it failed for good.
    const admission = await admitUnit(teamId, 'requests', null, resolvePolicy('overage'), 10)
    const publicId = `batch_${'f'.repeat(32)}`
    const resultPath = `${process.cwd()}/storage/maps/batches/${publicId}.ndjson`
    writeFileSync(resultPath, `${Array.from({ length: 4 }, (_, i) => JSON.stringify({ row: i, status: 'unmatched', result: null })).join('\n')}\n`)
    const stamp = new Date().toISOString()
    await db.insertInto('geocode_batches').values({
      public_id: publicId,
      team_id: teamId,
      project_id: projectId,
      api_key_id: 1,
      status: 'running',
      rows: 10,
      processed: 4,
      input_path: `${resultPath}.input`,
      result_path: resultPath,
      admission: JSON.stringify({ meter: admission.meter, counted: admission.counted }),
      billed_day: stamp.slice(0, 10),
      created_at: stamp,
      updated_at: stamp,
    } as never).execute()

    await failBatchJob(publicId, new Error('search engine down'))
    await failBatchJob(publicId, new Error('again'))
    await flushUsage()
    expect(await usageCounter.read(teamId, 'requests')).toBe(before + 4)
    expect(await batchRow(publicId)).toMatchObject({ status: 'failed', processed: 4, refunded: 6, error: 'search engine down' })

    for (let i = 0; i < 100 && queued.length === 0; i++)
      await Bun.sleep(10)
    const delivery = await findWebhookDelivery(queued[0]!)
    expect(JSON.parse(delivery!.payload)).toMatchObject({ type: 'batch.failed', data: { id: publicId, rows: 10, processed: 4, refunded_rows: 6 } })
  })

  it('gives back the unrun rows of a job cancelled while it runs, and deletes its files', async () => {
    const { teamId, projectId } = await testProject('Batch Cancel', { plan: 'mapshq_business_monthly' })
    await flushUsage()
    const before = await usageCounter.read(teamId, 'requests')
    const admission = await admitUnit(teamId, 'requests', null, resolvePolicy('overage'), 8)
    const publicId = `batch_${'c'.repeat(32)}`
    const base = `${process.cwd()}/storage/maps/batches/${publicId}`
    writeFileSync(`${base}.ndjson`, '')
    writeFileSync(`${base}.input.ndjson`, '')
    const stamp = new Date().toISOString()
    await db.insertInto('geocode_batches').values({
      public_id: publicId,
      team_id: teamId,
      project_id: projectId,
      api_key_id: 1,
      status: 'running',
      rows: 8,
      processed: 3,
      input_path: `${base}.input.ndjson`,
      result_path: `${base}.ndjson`,
      admission: JSON.stringify({ meter: admission.meter, counted: admission.counted }),
      created_at: stamp,
      updated_at: stamp,
    } as never).execute()

    await cancelBatchJob(publicId, teamId)
    await flushUsage()
    expect(await usageCounter.read(teamId, 'requests')).toBe(before + 3)
    expect(existsSync(`${base}.ndjson`)).toBe(false)
    expect(existsSync(`${base}.input.ndjson`)).toBe(false)
    expect(await db.selectFrom('geocode_batches').where('public_id', '=', publicId).selectAll().executeTakeFirst()).toBeUndefined()
    // A worker still holding it finds nothing to do.
    await runBatchJob(publicId)
  })
})
