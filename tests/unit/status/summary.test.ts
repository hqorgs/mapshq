import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { clearStatusSummary, foldMonitors, statusSummary, TTL_MS } from '../../../app/Status/summary'

describe('foldMonitors (#106)', () => {
  it('folds monitors into one state, ignoring paused and unchecked ones', () => {
    expect(foldMonitors([{ status: 'up' }, { status: 'paused' }])).toEqual({ state: 'operational', monitors: 1, down: 0 })
    expect(foldMonitors([{ status: 'up' }, { status: 'down' }])).toEqual({ state: 'degraded', monitors: 2, down: 1 })
    expect(foldMonitors([{ status: 'down' }, { status: 'down' }, { status: 'unknown' }])).toEqual({ state: 'outage', monitors: 2, down: 2 })
    expect(foldMonitors([{ status: 'paused' }])).toEqual({ state: 'unknown', monitors: 0, down: 0 })
    expect(foldMonitors([])).toEqual({ state: 'unknown', monitors: 0, down: 0 })
  })
})

describe('statusSummary (#106)', () => {
  const services = config.services as Record<string, unknown>
  const original = services.statushq

  beforeEach(() => {
    clearStatusSummary()
  })

  afterEach(() => {
    services.statushq = original
    clearStatusSummary()
  })

  function monitors(list: Array<{ status: string }>, calls: string[] = []) {
    return async (input: string, init?: RequestInit): Promise<Response> => {
      calls.push(`${input} ${new Headers(init?.headers).get('authorization') ?? ''}`)
      return Response.json({ monitors: list.map((m, i) => ({ id: `m${i}`, name: `Monitor ${i}`, url: null, uptimePercent: 100, lastCheckedAt: null, ...m })) })
    }
  }

  it('is unknown, with the status page, when StatusHQ is not connected', async () => {
    services.statushq = { url: 'https://statushq.org', key: undefined, readKey: undefined }
    const summary = await statusSummary({ now: 0 })
    expect(summary).toMatchObject({ state: 'unknown', url: 'https://status.mapshq.org', monitors: 0, down: 0 })
  })

  it('reads the monitors with the read key and remembers the answer for a minute', async () => {
    services.statushq = { url: 'https://statushq.test', readKey: 'read-key' }
    const calls: string[] = []
    const fetch = monitors([{ status: 'up' }, { status: 'down' }], calls)

    expect((await statusSummary({ fetch, now: 1_000 })).state).toBe('degraded')
    expect((await statusSummary({ fetch, now: 1_000 + TTL_MS - 1 })).state).toBe('degraded')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('https://statushq.test/api/v1/monitors')
    expect(calls[0]).toContain('read-key')

    await statusSummary({ fetch, now: 1_000 + TTL_MS })
    expect(calls).toHaveLength(2)
  })

  it('shows a monitor that went down, and its recovery, once the minute is over', async () => {
    services.statushq = { url: 'https://statushq.test', readKey: 'read-key' }
    const states = async (now: number, ...list: string[]) => (await statusSummary({ fetch: monitors(list.map(status => ({ status }))), now })).state
    expect(await states(0, 'up', 'up')).toBe('operational')
    expect(await states(TTL_MS, 'up', 'down')).toBe('degraded')
    expect(await states(2 * TTL_MS, 'up', 'up')).toBe('operational')
  })

  it('shares one read between concurrent callers', async () => {
    services.statushq = { url: 'https://statushq.test', readKey: 'read-key' }
    const calls: string[] = []
    const fetch = monitors([{ status: 'up' }], calls)
    const [a, b] = await Promise.all([statusSummary({ fetch, now: 5 }), statusSummary({ fetch, now: 5 })])
    expect(a.state).toBe('operational')
    expect(b).toEqual(a)
    expect(calls).toHaveLength(1)
  })

  it('is unknown, never an error, when StatusHQ fails', async () => {
    services.statushq = { url: 'https://statushq.test', readKey: 'read-key' }
    const summary = await statusSummary({ fetch: async () => new Response('nope', { status: 502 }), now: 9 })
    expect(summary.state).toBe('unknown')
  })
})
