import type { SwapAnswer, SwapStage } from '../../app/Data/bench/swap'
import { describe, expect, it } from 'bun:test'
import { formatSwapMarkdown, judgeSwap, runSwap, steadyLoad } from '../../app/Data/bench/swap'

/** Refresh under load (#41): what the requests saw decides, so the judge has to notice each way it can go wrong. */

const queries = [{ q: 'main st' }, { q: 'main str' }]

/** An API that serves one release and changes when told, a little after the command starts, as the real one does. */
function stage(answer: (live: string) => SwapAnswer = live => ({ status: 200, release: live, degraded: false })) {
  let live = 'a'
  let engine = true
  const change = async (to: string): Promise<void> => {
    await Bun.sleep(25)
    live = to
    await Bun.sleep(25)
  }
  return {
    send: async () => engine ? answer(live) : { status: 503, release: null, degraded: false },
    publish: change,
    rollback: () => change('a'),
    killEngine: async () => {
      engine = false
      await Bun.sleep(40)
      engine = true
    },
  } satisfies SwapStage
}

const swap = (over: Partial<SwapStage> = {}, base = stage()) => runSwap({ from: 'a', to: 'b', rps: 400, steadySec: 0.05, queries, stage: { ...base, ...over } })

describe('refresh under load (#41)', () => {
  it('passes when every request is answered, by the old release and then the new one', async () => {
    const run = await swap()
    const verdict = judgeSwap(run)
    expect(verdict).toEqual({ passed: true, reasons: [], overlapMs: { publish: 0, rollback: 0 } })
    expect(run.steps.map(s => s.phase)).toEqual(['before', 'publish', 'published', 'rollback', 'rolled back', 'engine killed', 'engine back'])
    expect(run.requests.filter(r => r.phase === 'published').every(r => r.release === 'b')).toBe(true)
    // The dead engine is reported, not held against the refresh.
    expect(run.requests.some(r => r.phase === 'engine killed' && r.status === 503)).toBe(true)

    const report = formatSwapMarkdown(run, verdict)
    expect(report).toContain('Verdict: PASS')
    expect(report).toMatch(/\| engine killed \| \d+\.\d s \| \d+ \| [1-9]\d* \|/)
  })

  it('fails on one failed request, and on one that nothing answered', async () => {
    let sent = 0
    const once = (what: () => SwapAnswer): SwapStage['send'] => {
      const base = stage()
      return async () => ++sent === 3 ? what() : await base.send()
    }
    const refused = judgeSwap(await swap({ send: once(() => ({ status: 503, release: null, degraded: false })) }))
    expect(refused.passed).toBe(false)
    expect(refused.reasons[0]).toMatch(/^before: 1 of \d+ requests failed \(503\)$/)

    sent = 0
    const lost = judgeSwap(await swap({ send: once(() => { throw new Error('connection reset') }) }))
    expect(lost.reasons[0]).toMatch(/requests failed \(no answer\)$/)
  })

  it('says why requests failed, after how long, and for which searches (#41)', () => {
    const steps = [{ phase: 'publish' as const, startedAt: 0, endedAt: 120_000 }]
    const request = (over: object) => ({ phase: 'publish' as const, q: 'main st', sentAt: 1_000, ms: 1_500, status: 503, release: null, degraded: false, reason: '503 unavailable: Search did not answer in time', ...over })
    const requests = [request({}), request({ sentAt: 90_000, ms: 1_510 }), request({ q: 'via roma', ms: 1_520 }), request({ status: 0, reason: 'no answer (TimeoutError)' }), request({ status: 200, reason: undefined, release: 'a' })]
    const run = { from: 'a', to: 'b', rps: 20, requests, steps }
    const report = formatSwapMarkdown(run, judgeSwap(run))
    expect(report).toContain('| publish | 503 unavailable: Search did not answer in time | 3 | 1510 | 1 | `main st` 2, `via roma` 1 |')
    expect(report).toContain('| publish | no answer (TimeoutError) | 1 | 1500 | 0 | `main st` 1 |')
    expect(formatSwapMarkdown({ ...run, requests: requests.slice(-1) }, judgeSwap(run))).not.toContain('Failed in')
  })

  it('fails when the old release still answers after the switch, or the answer names none', async () => {
    const stuck = judgeSwap(await swap({ publish: () => Bun.sleep(20) }))
    expect(stuck.reasons.some(r => /^published: \d+ requests were answered from a, not b$/.test(r))).toBe(true)
    expect(stuck.overlapMs.publish).toBeNull()

    const unnamed = judgeSwap(await swap({}, stage(() => ({ status: 200, release: null, degraded: false }))))
    expect(unnamed.reasons.some(r => r.includes('answered from no named release, not a or b'))).toBe(true)
  })

  it('stops the load and says why when the publish fails', async () => {
    let sent = 0
    const failing = swap({ send: async () => { sent++; return { status: 200, release: 'a', degraded: false } }, publish: async () => { throw new Error('failed the canary') } })
    expect(failing).rejects.toThrow('failed the canary')
    await failing.catch(() => {})
    const after = sent
    await Bun.sleep(30)
    expect(sent).toBe(after)
  })

  it('keeps sending at its rate while the API is silent', async () => {
    const release = Promise.withResolvers<SwapAnswer>()
    const load = steadyLoad({ queries, rps: 200, phase: () => 'before', send: () => release.promise })
    await Bun.sleep(100)
    release.resolve({ status: 200, release: 'a', degraded: false })
    const requests = await load.stop()
    expect(requests.length).toBeGreaterThanOrEqual(15)
    expect(requests[0]!.ms).toBeGreaterThan(50)
  })
})
