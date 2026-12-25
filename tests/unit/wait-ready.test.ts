import { describe, expect, it } from 'bun:test'
import { waitReady } from '../../scripts/wait-ready'

const COMMIT = '6458f2c8a1f350f196fcb7a9a4d3be528c4a952a'
const ready = (release = COMMIT) => () => Response.json({ status: 'ok', release, services: [{ name: 'search-engine', status: 'healthy', required: true }, { name: 'queue', status: 'failing', required: false }] })
const loading = () => Response.json({ status: 'critical', release: COMMIT, services: [{ name: 'search-engine', status: 'failing', required: true, reason: 'warming' }, { name: 'release', status: 'failing', required: true }] }, { status: 503 })
const down = () => new Response('<html>Bad gateway</html>', { status: 502 })
const refused = () => { throw new Error('ECONNREFUSED') }

/** Asks an API that gives these answers in turn, the last one for good, on a clock that only sleeping moves. */
async function wait(answers: Array<() => Response>, limitMs = 600_000) {
  let clock = 0
  let asked = 0
  const seen: string[] = []
  const left = await waitReady('https://api.example/ready', COMMIT, {
    limitMs,
    onChange: state => seen.push(state),
    fetch: async () => answers[Math.min(asked++, answers.length - 1)]!(),
    sleep: async (ms) => { clock += ms },
    now: () => clock,
  })
  return { left, seen, asked }
}

describe('waiting for a deploy to be ready (#276)', () => {
  it('is done after three good answers, whatever is not required', async () => {
    expect(await wait([ready()])).toEqual({ left: null, seen: [], asked: 3 })
  })

  it('waits for the engine to load, and says each change once', async () => {
    const { left, seen } = await wait([ready('08eec92d00000000000000000000000000000000'), refused, down, loading, loading, ready()])
    expect(left).toBeNull()
    expect(seen).toEqual(['still serving 08eec92', 'no answer (ECONNREFUSED)', 'HTTP 502 without a readiness answer', 'not ready: search-engine (warming), release'])
  })

  it('does not take a moment between two failures for ready', async () => {
    const { left, asked } = await wait([ready(), ready(), loading, ready()])
    expect(left).toBeNull()
    expect(asked).toBe(6)
  })

  it('fails with what is missing when the time is up', async () => {
    expect((await wait([loading], 60_000)).left).toBe('not ready: search-engine (warming), release')
  })
})
