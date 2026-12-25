import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAddresses } from '../../../app/Commands/MapsLoadtest'
import { httpInRelease, httpSearch } from '../../../app/Search/goldenSearch'
import { makeSampleRelease } from '../../fixtures/release'

const answer = (): Response => Response.json({ results: [{ id: 'mhq:street:1', text: 'High Street, Oxford OX1' }] })
const busy = (status: number, retryAfter?: string): Response => new Response('busy', { status, headers: retryAfter ? { 'Retry-After': retryAfter } : {} })

/** An API that gives these answers in turn, and what it was asked. */
function api(answers: Response[]) {
  const asked: Array<{ url: URL, headers: Record<string, string> }> = []
  const waited: number[] = []
  return {
    asked,
    waited,
    fetch: async (url: URL, init: { headers: Record<string, string> }) => {
      asked.push({ url, headers: init.headers })
      return answers.shift()!
    },
    sleep: async (ms: number) => { waited.push(ms) },
  }
}

describe('the golden suite against a running API (#59)', () => {
  it('asks whether the release has a feature', async () => {
    const server = api([answer(), new Response('{}', { status: 404 }), new Response('', { status: 521 }), answer(), new Response('', { status: 401 })])
    const has = httpInRelease('https://api.example', { key: 'mk_internal', ...server })
    expect(await has('mhq:address:1:11%20B')).toBe(true)
    expect(server.asked[0]!.url.pathname).toBe('/v1/retrieve/mhq%3Aaddress%3A1%3A11%2520B')
    expect(server.asked[0]!.headers).toEqual({ 'X-MapsHQ-Key': 'mk_internal' })
    expect(await has('mhq:place:2')).toBe(false)
    expect(await has('mhq:place:3')).toBe(true)
    await expect(has('mhq:place:4')).rejects.toThrow('HTTP 401')
  })

  it('sends the key, the row\'s context and reads the results', async () => {
    const server = api([answer()])
    const hits = await httpSearch('https://api.example', { key: 'mk_internal', ...server })({ q: 'high street', countries: ['GB'], proximity: { lat: 51.7, lng: -1.2 } })
    expect(hits).toEqual([{ id: 'mhq:street:1', text: 'High Street, Oxford OX1' }])
    expect(server.asked[0]!.headers).toEqual({ 'X-MapsHQ-Key': 'mk_internal' })
    expect(Object.fromEntries(server.asked[0]!.url.searchParams)).toEqual({ q: 'high street', limit: '5', countries: 'GB', proximity: '51.7,-1.2' })
  })

  it('waits out a busy moment for as long as the API asks', async () => {
    const server = api([busy(503), busy(429, '2'), answer()])
    expect(await httpSearch('https://api.example', server)({ q: 'high street' })).toHaveLength(1)
    expect(server.waited).toEqual([1000, 2000])
  })

  it('asks again when an answer came without its house numbers, and says so when it stays that way (#262)', async () => {
    const partly = () => new Response(answer().body, { headers: { 'X-MapsHQ-Degraded': '1' } })
    const seen: string[] = []
    const moment = api([partly(), partly(), answer()])
    expect(await httpSearch('https://api.example', { ...moment, onDegraded: q => seen.push(q) })({ q: 'high street' })).toHaveLength(1)
    expect(moment.waited).toEqual([1000, 2000])
    expect(seen).toEqual([])

    const stays = api([partly(), partly(), partly(), partly()])
    expect(await httpSearch('https://api.example', { ...stays, onDegraded: q => seen.push(q) })({ q: 'high street' })).toHaveLength(1)
    expect(stays.asked).toHaveLength(4)
    expect(seen).toEqual(['high street'])
  })

  it('gives an API that cannot be reached half a minute to come back, and says so (#262)', async () => {
    const seen: number[] = []
    const restart = api([busy(521), busy(521), busy(502), answer()])
    expect(await httpSearch('https://api.example', { ...restart, onUnreachable: s => seen.push(s) })({ q: 'high street' })).toHaveLength(1)
    expect(restart.waited).toEqual([2000, 4000, 8000])
    expect(seen).toEqual([521, 521, 502])

    // Back, but still starting: the busy rule takes over.
    const starting = api([busy(521), busy(503), answer()])
    expect(await httpSearch('https://api.example', starting)({ q: 'high street' })).toHaveLength(1)

    const gone = api([busy(521), busy(521), busy(521), busy(521), busy(521)])
    await expect(httpSearch('https://api.example', gone)({ q: 'a' })).rejects.toThrow('HTTP 521')
    expect(gone.asked).toHaveLength(5)
  })

  it('gives up on a spent quota at once, on an API that stays busy after four tries, and on a bad request', async () => {
    const quota = api([busy(429, '3573')])
    await expect(httpSearch('https://api.example', quota)({ q: 'a' })).rejects.toThrow('HTTP 429')
    expect(quota.waited).toEqual([])

    const down = api([busy(503), busy(503), busy(503), busy(503)])
    await expect(httpSearch('https://api.example', down)({ q: 'a' })).rejects.toThrow('HTTP 503')
    expect(down.asked).toHaveLength(4)

    const wrong = api([busy(400)])
    await expect(httpSearch('https://api.example', wrong)({ q: 'a' })).rejects.toThrow('HTTP 400')
    expect(wrong.asked).toHaveLength(1)
  })
})

describe('the addresses a load test types (#61)', () => {
  it('are the golden ones, or a release\'s own, in every context a form sends', async () => {
    const golden = await loadAddresses({ country: 'fr' })
    expect(golden.length).toBeGreaterThan(100)

    const dir = mkdtempSync(join(tmpdir(), 'mapshq-load-corpus-'))
    try {
      await makeSampleRelease(join(dir, 'r'), 'r')
      const corpus = await loadAddresses({ release: join(dir, 'r') })
      expect(corpus.some(a => /^\D+ \d+\S*, \d{5} \D+$/.test(a.q))).toBe(true)
      expect(await loadAddresses({ release: join(dir, 'r'), country: 'FR' })).toEqual([])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
    for (const has of [(a: typeof golden[number]) => a.countries && a.proximity, (a: typeof golden[number]) => !a.countries && !a.proximity])
      expect(golden.some(a => has(a))).toBe(true)
  })
})
