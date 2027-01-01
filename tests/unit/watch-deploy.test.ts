import type { Answer } from '../../scripts/watch-deploy'
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { problemOf, watchDeploy, watchMarkdown } from '../../scripts/watch-deploy'

const at = (second: number): number => Date.UTC(2027, 0, 1, 11, 15, second)
const OLD = '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const NEW = '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

describe('watching the API during a deploy (#491)', () => {
  it('takes suggestions for an answer, and nothing less', () => {
    expect(problemOf('suggest', 200, { features: [{}] })).toBeUndefined()
    expect(problemOf('suggest', 200, { features: [] })).toBe('no suggestions')
    expect(problemOf('suggest', 200, null)).toBe('no suggestions')
    expect(problemOf('ready', 200, { status: 'ok' })).toBeUndefined()
    expect(problemOf('ready', 502, null)).toBe('HTTP 502')
    expect(problemOf('ready', 503, { services: [{ name: 'search-engine', status: 'failing', required: true }, { name: 'queue', status: 'failing' }] })).toBe('search-engine')
  })

  it('asks for both until it is stopped, with the key on searches only', async () => {
    const stop = new AbortController()
    const asked: Array<[string, string | undefined]> = []
    const fetcher = (async (url: string, init: { headers: Record<string, string> }) => {
      asked.push([new URL(url).pathname, init.headers.authorization])
      if (asked.length === 6) stop.abort()
      if (asked.length === 3) throw new Error('ECONNREFUSED')
      return Response.json(url.includes('suggest') ? { features: [{}] } : { release: OLD })
    }) as unknown as typeof fetch
    const answers = await watchDeploy(stop.signal, { url: 'https://api.example', key: 'k', everyMs: 1, fetch: fetcher })
    expect(asked).toEqual(Array.from({ length: 3 }, () => [['/api/health/ready', undefined], ['/v1/suggest', 'Bearer k']] as Array<[string, string | undefined]>).flat())
    expect(answers.map(answer => answer.problem)).toEqual([undefined, undefined, 'ECONNREFUSED', undefined, undefined, undefined])
  })

  it('asks for no searches without a key, and ends by itself', async () => {
    const fetcher = (async () => Response.json({ release: OLD })) as unknown as typeof fetch
    const answers = await watchDeploy(new AbortController().signal, { everyMs: 1, limitMs: 5, fetch: fetcher })
    expect(new Set(answers.map(answer => answer.what))).toEqual(new Set(['ready']))
  })

  it('reports counts, the change of version and each failure', () => {
    const answers: Answer[] = [
      { at: at(2), what: 'ready', status: 200, ms: 30, release: NEW },
      { at: at(0), what: 'ready', status: 200, ms: 20, release: OLD },
      { at: at(1), what: 'ready', status: 503, ms: 900, release: OLD, problem: 'search-engine' },
      { at: at(1), what: 'suggest', status: 200, ms: 60 },
    ]
    expect(watchMarkdown(answers).split('\n')).toEqual([
      '### The API while it was deployed', '',
      '| Asked | Requests | Failed | Median | Slowest |', '|---|---|---|---|---|',
      '| Readiness | 3 | 1 | 30 ms | 900 ms |', '| Suggestions | 1 | 0 | 60 ms | 60 ms |', '',
      'Version: 11:15:02 UTC 1111111 → 2222222', '',
      '- 11:15:01 UTC ready: search-engine (900 ms)', '',
    ])
  })

  it('says so when nothing was swapped, and cuts a long list', () => {
    const down = Array.from({ length: 25 }, (_, i): Answer => ({ at: at(i), what: 'ready', status: 0, ms: 5, problem: 'ECONNREFUSED' }))
    const text = watchMarkdown(down)
    expect(text).toContain('The version did not change while it was watched.')
    expect(text).toContain('- and 5 more')
  })

  it('runs around the whole deploy and never fails it', () => {
    const workflow = readFileSync(join(import.meta.dir, '../../.github/workflows/deploy.yml'), 'utf8')
    const step = (name: string): number => workflow.indexOf(`- name: ${name}\n`)
    expect(step('Watch the live API from here on')).toBeLessThan(step('Deploy'))
    expect(step('Say how the API answered meanwhile')).toBeGreaterThan(step('Wait until search is ready'))
    expect(workflow.slice(step('Say how the API answered meanwhile'))).toContain('continue-on-error: true')
  })
})
