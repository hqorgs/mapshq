import type { ErrorReport, LogRecord } from '@stacksjs/types'
import process from 'node:process'
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { config } from '@stacksjs/config'
import { errorContext as errorTags } from '@stacksjs/error-handling'
import { registerErrorReporter } from '@stacksjs/error-handling/reporters'
import { log, REDACTED_VALUE, registerTransport, report } from '@stacksjs/logging'
import { http } from '@stacksjs/testing'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { errorContext } from '../../app/Support/mapsKeyContext'
import { forbiddenFieldsIn } from '../../app/Support/privacy'
import { resetRequestLog } from '../../app/Support/requestLog'
import { MapsTestError, queueTestError, sendTestError } from '../../app/Support/testError'
import { freshBillingState } from '../fixtures/billing'
import { featureProject, testKey } from '../fixtures/keys'

/**
 * Error reporting (#100): `buddy maps:test-error` sends one tagged error down
 * the path a failing request takes, and every log line and error report of a
 * `/v1` request says who made it, never with the key itself.
 */

const events: ErrorReport[] = []
const records: LogRecord[] = []
const detach: Array<() => void> = []
const settings = config.mapshq.logging as { sampleRate: number, slowMs: number, maxPerMinute: number }
const before = { ...settings }

describe('error reporting (#100)', () => {
  beforeAll(async () => {
    await freshBillingState('error-reporting')
    detach.push(registerErrorReporter({ name: 'error-reporting-test', report: event => { events.push(event) } }))
    detach.push(registerTransport({ name: 'error-reporting-test', level: 'debug', log: record => records.push(record) }))
  }, 60_000)

  afterAll(() => {
    for (const off of detach.splice(0)) off()
    Object.assign(settings, before)
  })

  it('sends a deliberate error to every reporter, searchable by its marker', async () => {
    events.length = 0
    const receipt = await sendTestError(new Date('2026-12-08T09:30:00Z'))

    expect(receipt.marker).toMatch(/^maps-test-20261208093000-[0-9a-f]{8}$/)
    expect(receipt.reporters).toContain('error-reporting-test')
    expect(events).toHaveLength(1)
    expect(events[0]!.error).toBeInstanceOf(MapsTestError)
    expect(events[0]!.error.name).toBe('MapsTestError')
    expect(events[0]!.error.message).toContain(receipt.marker)
    expect(events[0]!.context).toMatchObject({ test: true, marker: receipt.marker })
    expect(forbiddenFieldsIn(events[0]!.context)).toEqual([])
  })

  it('queues a job that fails with a marker of its own', async () => {
    const { default: ReportTestErrorJob } = await import('../../app/Jobs/ReportTestErrorJob')
    const dispatched = spyOn(ReportTestErrorJob, 'dispatch').mockResolvedValue(undefined as never)
    try {
      const marker = await queueTestError(new Date('2026-12-08T09:30:00Z'))
      expect(marker).toMatch(/^maps-test-20261208093000-[0-9a-f]{8}$/)
      expect(dispatched).toHaveBeenCalledWith({ marker })
      await expect(ReportTestErrorJob.handle({ marker })).rejects.toThrow(marker)
    }
    finally {
      dispatched.mockRestore()
    }
  })

  it('says whether BugHQ was one of the reporters', async () => {
    // Locally config/monitoring.ts builds no BugHQ reporter.
    expect((await sendTestError()).bughq).toBe(false)

    const bughq: ErrorReport[] = []
    detach.push(registerErrorReporter({ name: 'bughq', report: event => { bughq.push(event) } }))
    const receipt = await sendTestError()
    expect(receipt.bughq).toBe(true)
    expect(bughq).toHaveLength(1)
    expect(bughq[0]!.error.message).toContain(receipt.marker)
  })

  it('redacts the forbidden fields from a report, matching whole keys only', async () => {
    events.length = 0
    report(new Error('scrub check'), {
      context: { q: 'Main Street 1', Query: 'Elm', address: '1 Main St', ip_address: '203.0.113.9', request_id: 'req-1', description: 'kept', zip_code: '10115' },
    })
    expect(events).toHaveLength(1)
    const context = events[0]!.context as Record<string, unknown>
    for (const key of ['q', 'Query', 'address', 'ip_address'])
      expect(context[key]).toBe(REDACTED_VALUE)
    expect(context).toMatchObject({ request_id: 'req-1', description: 'kept', zip_code: '10115' })
    expect(JSON.stringify(events[0])).not.toContain('Main Street 1')
  })

  it('reports a logged error once, and a plain line not at all', async () => {
    events.length = 0
    const error = new Error('logged, not reported')
    log.error('the queue is unhappy')
    log.error('could not write the export', error)
    report(error)
    const until = Date.now() + 2000
    while (!events.length && Date.now() < until)
      await new Promise(resolve => setTimeout(resolve, 10))
    expect(events.map(event => event.error.message)).toEqual(['logged, not reported'])
  })

  it('tags BugHQ with the deployed commit Stacks loads from .stacks-release, unless BUGHQ_RELEASE overrides it', async () => {
    const saved = { app: process.env.APP_RELEASE, bughq: process.env.BUGHQ_RELEASE }
    const sha = 'a'.repeat(40)
    try {
      process.env.APP_RELEASE = sha
      delete process.env.BUGHQ_RELEASE
      expect((await import('../../config/monitoring.ts?app-release' as string)).default.bughq.release).toBe(sha)
      process.env.BUGHQ_RELEASE = 'override'
      expect((await import('../../config/monitoring.ts?bughq-release' as string)).default.bughq.release).toBe('override')
    }
    finally {
      for (const [key, value] of [['APP_RELEASE', saved.app], ['BUGHQ_RELEASE', saved.bughq]] as const) {
        if (value === undefined)
          delete process.env[key]
        else
          process.env[key] = value
      }
    }
  })

  it('names the route without the address id a retrieve carries', async () => {
    const { teamId, projectId } = await featureProject()
    const context = errorContext({ url: 'http://localhost/v1/retrieve/addr_123abc?session=s1' }, {
      key: { id: 41 } as never,
      projectId,
      teamId,
      entitlements: { plan: 'business' } as never,
      throttled: false,
      source: 'api',
    })
    expect(context).toEqual({ route: '/v1/retrieve', team_id: teamId, project_id: projectId, key_id: 41, plan: 'business', source: 'api' })
  })

  it('puts who made a /v1 request on every log line of it, and never the key', async () => {
    const { key, headers } = await testKey()
    const { teamId, projectId } = await featureProject()
    records.length = 0
    resetRequestLog()
    Object.assign(settings, { sampleRate: 1, slowMs: 60_000, maxPerMinute: 6000 })

    const response = await http.get('/v1/suggest', { query: { q: 'Main Street' }, headers: { ...headers, 'X-Request-Id': 'error-context-1' } })
    expect(response.status).toBe(200)

    const until = Date.now() + 3000
    const requestLine = (): LogRecord | undefined => records.find(r => String(r.args[0]).startsWith('GET /v1/suggest'))
    while (!requestLine() && Date.now() < until)
      await new Promise(resolve => setTimeout(resolve, 10))

    const line = requestLine()
    expect(line).toBeDefined()
    expect(line!.context).toMatchObject({ route: '/v1/suggest', team_id: teamId, project_id: projectId, source: 'api' })
    expect(typeof line!.context?.key_id).toBe('number')
    expect(typeof line!.context?.plan).toBe('string')
    expect(forbiddenFieldsIn(line!.context)).toEqual([])
    expect(JSON.stringify(records)).not.toContain(key)
  })

  it('reports a failing /v1 request without its key, its query text or the address it named', async () => {
    const { key, headers } = await testKey()
    const { teamId } = await featureProject()
    events.length = 0
    const tags: Array<Record<string, string>> = []
    detach.push(registerErrorReporter({ name: 'tags-test', report: () => { tags.push(errorTags.getTags()) } }))
    const search = spyOn(MemoryStreetIndex.prototype, 'search').mockImplementation(() => {
      throw new Error('engine down for the report check')
    })
    try {
      const response = await http.get('/v1/suggest', { query: { q: 'Friedrichstraße 43 Berlin' }, headers: { ...headers, 'X-Request-Id': 'error-report-2' } })
      expect(response.status).toBeGreaterThanOrEqual(500)
    }
    finally {
      search.mockRestore()
    }
    const until = Date.now() + 3000
    while (!events.length && Date.now() < until)
      await new Promise(resolve => setTimeout(resolve, 10))
    // BugHQ indexes the tag, so an account's errors can be listed (#127).
    expect(tags[0]).toMatchObject({ team: String(teamId) })
    expect(errorTags.getTags()).toEqual({})
    expect(events.length).toBeGreaterThan(0)
    // Everything a reporter is handed: the error's message and stack, and the context.
    const payload = events.map(e => `${e.error.message}\n${e.error.stack ?? ''}\n${JSON.stringify(e.context ?? {})}`).join('\n')
    expect(payload).toContain('engine down for the report check')
    expect(events[0]!.context).toMatchObject({ route: '/v1/suggest', trace_id: 'error-report-2', status: 500 })
    expect(payload).not.toContain(key)
    expect(payload).not.toMatch(/Friedrichstra(ß|%C3%9F|ss)e/i)
    for (const event of events)
      expect(forbiddenFieldsIn(event.context ?? {})).toEqual([])
  })
})
