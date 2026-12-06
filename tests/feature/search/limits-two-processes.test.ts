import type { Subprocess } from 'bun'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import process from 'node:process'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { refreshDatabase } from '@stacksjs/testing/database'
import { testProject } from '../../fixtures/keys'

/**
 * Limits hold across processes (#74, #80). Two API processes share one Redis,
 * as production's do: a key's per-second budget, an address's budget of
 * refusals and a Free team's monthly allowance are spent once between them,
 * not once in each. Needs a Redis:
 * set MAPSHQ_TEST_REDIS_URL (CI runs one).
 */
const redisUrl = process.env.MAPSHQ_TEST_REDIS_URL
const prefix = `mapshq-limits-test-${process.pid}`

/** Free's monthly requests in the two processes: small enough to spend in one burst. */
const FREE_REQUESTS = 6

describe.skipIf(!redisUrl)('limits across two processes (#74, #80)', () => {
  const servers: Subprocess[] = []
  const ports: number[] = []
  let key = ''
  let quotaKey = ''

  async function start(): Promise<void> {
    const child = Bun.spawn(['bun', 'run', 'tests/fixtures/v1-server.ts'], {
      cwd: new URL('../../..', import.meta.url).pathname,
      env: { ...process.env, MAPSHQ_LIMITS_REDIS_URL: redisUrl!, MAPSHQ_LIMITS_PREFIX: prefix, MAPSHQ_FREE_REQUESTS: String(FREE_REQUESTS), MAPS_METERING_FLUSH_SECONDS: '1', STACKS_RATE_LIMIT_SCALE: '1' },
      stdout: 'pipe',
      stderr: 'inherit',
    })
    servers.push(child)
    const reader = child.stdout.getReader()
    let seen = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done)
        throw new Error(`API process exited before listening: ${seen}`)
      seen += new TextDecoder().decode(value)
      const port = /PORT (\d+)/.exec(seen)?.[1]
      if (port) {
        ports.push(Number(port))
        return
      }
    }
  }

  async function flushPrefix(): Promise<void> {
    const redis = new Bun.RedisClient(redisUrl!)
    const found = await redis.send('KEYS', [`*${prefix}*`]) as string[]
    if (found.length)
      await redis.send('DEL', found)
    redis.close()
  }

  beforeAll(async () => {
    await refreshDatabase()
    const { projectId } = await testProject('Two Processes')
    key = (await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'Two processes', kind: 'secret', scopes: ['geocode'] })).plaintext
    const quota = await testProject('Two Processes Quota')
    quotaKey = (await createApiKey({ owner: { type: 'Project', id: quota.projectId }, name: 'Two processes quota', kind: 'secret', scopes: ['geocode'] })).plaintext
    await flushPrefix()
    await Promise.all([start(), start()])
  }, 120_000)

  afterAll(async () => {
    // SIGTERM, as a deploy sends; a process that ignored it would outlive the run.
    await Promise.all(servers.map(async (server) => {
      server.kill('SIGTERM')
      const stuck = setTimeout(() => server.kill('SIGKILL'), 5000)
      await server.exited
      clearTimeout(stuck)
      expect(server.signalCode).toBe('SIGTERM')
    }))
    if (redisUrl)
      await flushPrefix()
  })

  const get = (i: number, headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${ports[i % 2]}/v1/attribution`, { headers })

  it('spends one key\'s per-second budget once between both processes', async () => {
    const plan = (config.saas as unknown as { plans: Array<{ key: string, limits: { ratePerSecond: number } }> }).plans.find(p => p.key === 'free')!
    const max = plan.limits.ratePerSecond
    const statuses: number[] = []
    for (let i = 0; i < max * 2; i++)
      statuses.push((await get(i, { 'X-MapsHQ-Key': key })).status)
    expect(statuses.slice(0, max)).toEqual(Array.from({ length: max }, () => 200))
    expect(statuses.slice(max)).toEqual(Array.from({ length: max }, () => 429))
  })

  it('spends an address\'s budget of refusals once between both processes', async () => {
    const max = (config.mapshq.keys as { refusedPerMinute: number }).refusedPerMinute
    const statuses: number[] = []
    for (let i = 0; i < max + 2; i++)
      statuses.push((await get(i, { 'X-MapsHQ-Key': `mapshq_sk_guess${i}` })).status)
    expect(statuses.slice(0, max)).toEqual(Array.from({ length: max }, () => 401))
    expect(statuses.slice(max)).toEqual([429, 429])
  })

  it('admits no more than a Free team\'s allowance between both processes, even at once', async () => {
    // One burst within the key's per-second budget, split across both processes and in flight together.
    const burst = async (size: number) => Promise.all(Array.from({ length: size }, async (_, i) => {
      const res = await fetch(`http://127.0.0.1:${ports[i % 2]}/v1/search?q=pennsylvania`, { headers: { 'X-MapsHQ-Key': quotaKey } })
      return { status: res.status, code: res.status === 200 ? null : (await res.json() as { code: string }).code }
    }))
    const first = await burst(10)
    const admitted = first.filter(a => a.status === 200).length
    // Never past the allowance. A process may still hold units it leased and
    // did not spend; they come back at its next flush (1 s here).
    expect(admitted).toBeLessThanOrEqual(FREE_REQUESTS)
    expect(first.filter(a => a.status !== 200).every(a => a.status === 429 && a.code === 'quota_exceeded')).toBe(true)
    await Bun.sleep(2_100)
    const second = await burst(10)
    expect(admitted + second.filter(a => a.status === 200).length).toBe(FREE_REQUESTS)
    expect(second.filter(a => a.status !== 200).every(a => a.status === 429 && a.code === 'quota_exceeded')).toBe(true)
  })
})
