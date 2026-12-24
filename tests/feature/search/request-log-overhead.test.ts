import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { registerTransport } from '@stacksjs/logging'
import { createLogHqTransport } from '@stacksjs/logging/loghq'
import { refreshDatabase } from '@stacksjs/testing/database'
import type { AnsweredRequest } from '../../../app/Support/requestLog'
import { debugLogging, logRequest, resetRequestLog } from '../../../app/Support/requestLog'

/**
 * What the request log costs a `/v1/suggest` answer (#102), at its most
 * expensive: every answer logged, not 1 in 100, with LogHQ's own transport
 * attached and delivering to a local server. What the answer waits for must stay
 * under 1 ms at p95. The line itself is written after the answer has gone, on the
 * same event loop, so its usual cost is held to the same limit.
 */
describe('request log overhead (#102)', () => {
  const settings = config.mapshq.logging as { sampleRate: number, slowMs: number, maxPerMinute: number }
  const privacy = config.mapshq.privacy as { queryHashKey: string }
  const before = { settings: { ...settings }, hashKey: privacy.queryHashKey }
  const detach: (() => void)[] = []
  let server: ReturnType<typeof Bun.serve>
  let received = 0
  let written: () => void = () => {}

  beforeAll(async () => {
    await refreshDatabase()
    server = Bun.serve({
      port: 0,
      async fetch(request) {
        received += (await request.text()).split('/v1/suggest 200').length - 1
        return Response.json({ accepted: 1, skipped: 0 })
      },
    })
    const loghq = createLogHqTransport({ key: 'local-test', baseUrl: server.url.origin, project: 'MapsHQ', channel: 'mapshq', level: 'info', environment: 'production' })
    if (!loghq)
      throw new Error('The LogHQ transport was not created')
    detach.push(registerTransport(loghq))
    // Transports run in order, so this one marks the line as handed to LogHQ's.
    detach.push(registerTransport({ name: 'overhead-test', level: 'info', log: () => written() }))
    Object.assign(settings, { sampleRate: 1, slowMs: 60_000, maxPerMinute: 1_000_000 })
    privacy.queryHashKey = 'overhead-test-key'
    resetRequestLog()
    await debugLogging(1)
  }, 60_000)

  afterAll(() => {
    for (const stop of detach)
      stop()
    void server.stop(true)
    Object.assign(settings, before.settings)
    privacy.queryHashKey = before.hashKey
    resetRequestLog()
  })

  const answer = (i: number): AnsweredRequest => ({
    requestId: `req_${i}`,
    method: 'GET',
    url: `http://localhost/v1/suggest?q=${i}%20pennsylvania%20avenue%20washington&limit=5`,
    status: 200,
    durationMs: 12.3,
    endpoint: 'suggest',
    teamId: 1,
    projectId: 1,
    keyId: 1,
    source: 'server',
    country: 'US',
    results: 5,
  } as AnsweredRequest)

  /** Milliseconds the answer waited, and until its line reached every transport. */
  async function measure(i: number): Promise<[number, number]> {
    const done = new Promise<void>((resolve) => { written = resolve })
    const start = performance.now()
    logRequest(answer(i))
    const waited = performance.now() - start
    await done
    return [waited, performance.now() - start]
  }

  it('makes an answer wait under 1 ms at p95', async () => {
    for (let i = 0; i < 200; i++)
      await measure(i)
    const waits: number[] = []
    const totals: number[] = []
    for (let i = 0; i < 2000; i++) {
      const [waited, total] = await measure(i)
      waits.push(waited)
      totals.push(total)
    }
    const at = (samples: number[], share: number): number => samples.toSorted((a, b) => a - b)[Math.floor(samples.length * share)]!
    console.log(`request log: answer waits p50 ${at(waits, 0.5).toFixed(4)} ms, p95 ${at(waits, 0.95).toFixed(4)} ms; whole line p50 ${at(totals, 0.5).toFixed(3)} ms, p95 ${at(totals, 0.95).toFixed(3)} ms`)
    expect(at(waits, 0.95)).toBeLessThan(1)
    expect(at(totals, 0.5)).toBeLessThan(1)

    // The lines really went out through LogHQ's transport.
    const until = Date.now() + 8000
    while (received === 0 && Date.now() < until)
      await Bun.sleep(50)
    expect(received).toBeGreaterThan(0)
  }, 60_000)
})
