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
import { setAddressStore } from '../../../app/Search/runtime'
import { teamOwner } from '../../../app/Webhooks/customer'
import { featureProject, testProject } from '../../fixtures/keys'
import { activateSampleRelease } from '../../fixtures/release'
import { sampleStore } from '../../fixtures/sample'

/**
 * Batch geocoding (#142, #143): every row admitted before the job is
 * accepted, all or none; a job that stops gives back the rows it never ran;
 * a worker that dies resumes where the result file ends; completion and
 * failure reach the team's signed webhook endpoints. The test queue runs a
 * job as it is dispatched (QUEUE_DRIVER sync).
 */

type Plan = { key: string, limits: Record<string, number | null> }
const freePlan = (): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === 'free')!

interface Job { id: string, mode: string, status: string, rows: number, processed: number, result_url: string | null }

async function batchKey(projectId: number, scopes: string[] = ['batch']): Promise<string> {
  return (await createApiKey({ owner: { type: 'Project', id: projectId }, name: `Batch ${projectId}`, kind: 'secret', scopes })).plaintext
}

function submit(key: string, rows: unknown[], extra: Record<string, unknown> = {}): Promise<Response> {
  return http.post('/v1/batch', { headers: { 'X-MapsHQ-Key': key }, body: { rows, ...extra } })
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
    // The sample's Tier 2 store too: verify mode resolves house numbers (rooftop), which Tier 1 alone cannot.
    setAddressStore(sampleStore())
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
    setAddressStore(null, null)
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
  it('mode verify checks each structured row like POST /v1/verify, and says so in the job and its webhook', async () => {
    const { teamId, projectId } = await testProject('Batch Verify')
    const key = await batchKey(projectId, ['batch', 'verify'])
    await createWebhookEndpoint(teamOwner(teamId), { url: 'http://127.0.0.1:9/verify-batches', events: ['batch.completed'] })

    const res = await submit(key, [
      { line: '1600 Pennsylvania Ave NW', city: 'Washington', region: 'DC', postalCode: '20500', country: 'US' },
      { line: '99999 Nonexistent Zzzzz Way', city: 'Nowhereville', postalCode: '99999' },
    ], { mode: 'verify' })
    expect(res.status).toBe(202)
    const job = await res.json() as Job
    expect(job.mode).toBe('verify')

    const status = await (await http.get(`/v1/batch/${job.id}`, { headers: { 'X-MapsHQ-Key': key } })).json() as Job
    expect(status).toMatchObject({ mode: 'verify', status: 'completed', rows: 2, processed: 2 })
    const row = await batchRow(job.id)
    expect(row.mode).toBe('verify')
    expect(Number(row.matched)).toBe(1)

    const lines = readFileSync(row.result_path, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    expect(lines[0]).toMatchObject({ row: 0, status: 'matched', result: { postalCode: '20500', confidence: 'rooftop', country: 'US' } })
    // A VerifiedAddress, not a geocoding result.
    expect(typeof lines[0].result.latitude).toBe('number')
    expect(lines[0].result.properties).toBeUndefined()
    expect(lines[1]).toMatchObject({ row: 1, status: 'unmatched', result: null })

    for (let i = 0; i < 100 && queued.length === 0; i++)
      await Bun.sleep(10)
    expect(queued).toHaveLength(1)
    const delivery = await findWebhookDelivery(queued[0]!)
    expect(JSON.parse(delivery!.payload)).toMatchObject({ type: 'batch.completed', data: { id: job.id, mode: 'verify', rows: 2, matched: 1 } })
  })

  it('a search job says it searched; refuses an unknown mode, a verify row without its fields, and a key without verify, counting nothing', async () => {
    const { teamId, projectId } = await testProject('Batch Verify Refusals')
    const searchOnly = await batchKey(projectId)
    const both = await batchKey(projectId, ['batch', 'verify'])
    await flushUsage()
    const before = await usageCounter.read(teamId, 'requests')

    const search = await submit(searchOnly, rowsOf(1))
    expect(search.status).toBe(202)
    expect((await search.json() as Job).mode).toBe('search')
    await flushUsage()
    const afterSearch = await usageCounter.read(teamId, 'requests')
    expect(afterSearch).toBe(before + 1)

    const unknown = await submit(both, rowsOf(1), { mode: 'reverse' })
    expect(unknown.status).toBe(400)
    expect(await unknown.json()).toMatchObject({ code: 'invalid_parameter', param: 'mode' })

    const freeForm = await submit(both, [{ line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500' }, 'Pennsylvania Ave NW, Washington'], { mode: 'verify' })
    expect(freeForm.status).toBe(422)
    const problem = await freeForm.json() as { code: string, detail: string }
    expect(problem.code).toBe('unprocessable')
    expect(problem.detail).toContain('rows[1]')

    const noScope = await submit(searchOnly, [{ line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500' }], { mode: 'verify' })
    expect(noScope.status).toBe(403)
    expect(await noScope.json()).toMatchObject({ code: 'scope_not_allowed', param: 'mode' })

    await flushUsage()
    expect(await usageCounter.read(teamId, 'requests')).toBe(afterSearch)
  })

  it('takes mode from the query with a CSV body', async () => {
    const { projectId } = await testProject('Batch Verify CSV')
    const key = await batchKey(projectId, ['batch', 'verify'])
    const csv = 'line,city,region,postalCode,country\n1600 Pennsylvania Ave NW,Washington,DC,20500,US\n'
    const res = await http.post('/v1/batch?mode=verify', { headers: { 'X-MapsHQ-Key': key, 'Content-Type': 'text/csv' }, body: csv })
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ mode: 'verify', rows: 1 })
  })
})
