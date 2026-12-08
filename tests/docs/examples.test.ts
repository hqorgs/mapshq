import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { example, retrieve, suggest } from '../../docs/examples/quickstart/suggest'
import { bootContractApp, routerFetch } from '../fixtures/contract'

/**
 * Every code sample the docs include (#118) runs here against the local
 * `/v1` router: key check, metering, search and retrieve, exactly as a
 * customer's call would. A page shows a sample only by including its file
 * (`<<< @/examples/...`), so what the docs say is what this test ran.
 */

const EXAMPLES = join(import.meta.dir, '../../docs/examples')
const BASE_URL = 'http://localhost'
let app: Awaited<ReturnType<typeof bootContractApp>>

beforeAll(async () => {
  app = await bootContractApp('docs-examples', 'docs examples')
}, 60_000)

afterAll(async () => {
  await app.restore()
})

/** The lines between `#region name` and `#endregion name`, as the docs include them. */
function region(file: string, name: string): string {
  const text = readFileSync(join(EXAMPLES, file), 'utf8')
  const match = text.match(new RegExp(`#region ${name}\\n([\\s\\S]*?)\\n[^\\n]*#endregion ${name}`))
  if (!match)
    throw new Error(`${file} has no region ${name}`)
  return match[1]!
}

describe('quickstart samples (#118)', () => {
  it('curl: the documented request answers suggestions', async () => {
    const command = region('quickstart/suggest.sh', 'suggest').replace(/\\\n\s*/g, ' ')
    const url = new URL(command.match(/"(https:\/\/api\.mapshq\.org[^"]+)"/)![1]!)
    for (const [, name, value] of command.matchAll(/--data-urlencode "([^=]+)=([^"]*)"/g))
      url.searchParams.set(name!, value!)
    const header = command.match(/-H "X-MapsHQ-Key: \$MAPSHQ_KEY"/)
    expect(header).not.toBeNull()

    const local = new URL(`${url.pathname}${url.search}`, BASE_URL)
    const response = await routerFetch(local, { headers: { 'X-MapsHQ-Key': app.apiKey } })
    expect(response.status).toBe(200)
    const body = await response.json() as { results: Array<{ text: string }> }
    expect(body.results[0]!.text).toContain('Pennsylvania Avenue NW')
  })

  it('fetch: suggest, then retrieve the pick, in one session', async () => {
    const options = { key: app.apiKey, sessionToken: crypto.randomUUID(), baseUrl: BASE_URL, fetch: routerFetch }
    const suggestions = await suggest('1600 pennsylvania', options)
    expect(suggestions[0]!.text).toContain('1600 Pennsylvania Avenue NW')
    expect(suggestions[0]!.properties.confidence).toBe('rooftop')

    const picked = await retrieve(suggestions[0]!.id, options)
    expect(picked?.center).toEqual({ lat: expect.closeTo(38.8977, 3), lng: expect.closeTo(-77.0365, 3) })
  })

  it('fetch: the usage example runs end to end', async () => {
    const result = await example(app.apiKey, { baseUrl: BASE_URL, fetch: routerFetch })
    expect(result?.text).toContain('Pennsylvania Avenue NW')
  })

  it('the answer the quickstart shows is the answer the API gives', async () => {
    const page = readFileSync(join(EXAMPLES, '../quickstart.md'), 'utf8')
    const shown = JSON.parse(page.match(/```json\n([\s\S]*?)\n```/)![1]!.replace('"…"', '""')) as { results: Array<Record<string, any>> }
    const response = await routerFetch(new URL('/v1/suggest?q=1600%20pennsylvania&countries=US', BASE_URL), { headers: { 'X-MapsHQ-Key': app.apiKey } })
    const actual = (await response.json() as { results: Array<Record<string, any>> }).results[0]!
    const expected = shown.results[0]!
    expect(actual.id).toBe(expected.id)
    expect(actual.text).toBe(expected.text)
    expect(actual.placeType).toBe(expected.placeType)
    expect(actual.center).toEqual({ lat: expect.closeTo(expected.center.lat, 4), lng: expect.closeTo(expected.center.lng, 4) })
    expect(actual.properties).toMatchObject(expected.properties)
  })

  it('fetch: an API error surfaces as its code', async () => {
    await expect(suggest('x', { key: 'mapshq_sk_not_a_key', sessionToken: crypto.randomUUID(), baseUrl: BASE_URL, fetch: routerFetch })).rejects.toThrow(/invalid_key/)
  })
})

describe('the limits page (#118)', () => {
  it('states the allowances and rate limits config/saas.ts bills by', async () => {
    const { default: saas } = await import('../../config/saas')
    const page = readFileSync(join(EXAMPLES, '../limits.md'), 'utf8')
    const row = (label: string): string[] => {
      const line = page.split('\n').find(l => l.startsWith(`| ${label} |`))
      if (!line)
        throw new Error(`limits.md has no row "${label}"`)
      return line.split('|').slice(2, -1).map(cell => cell.trim())
    }
    const plans = ['free', 'pro', 'business'].map(key => saas.plans.find(p => p.key === key)!)
    const n = (value: number): string => value.toLocaleString('en-US')
    expect(row('Typeahead sessions a month')).toEqual(plans.map(p => n(p.limits!.sessions as number)))
    expect(row('Requests a month')).toEqual(plans.map(p => n(p.limits!.requests as number)))
    expect(row('Permanent geocodes a month')).toEqual(plans.map(p => n(p.limits!.geocode_permanent as number)))
    expect(row('Requests per second, per key')).toEqual(plans.map(p => n(p.limits!.ratePerSecond as number)))
    expect(row('Team members')).toEqual(plans.map(p => n(p.limits!.seats as number)))
    expect(row('Past the monthly allowance')).toEqual(plans.map(p => p.overage ? 'Billed as overage' : 'Refused until the month renews'))
  })

  it('states the per-request limits config/mapshq.ts enforces', async () => {
    const { default: mapshq } = await import('../../config/mapshq')
    const page = readFileSync(join(EXAMPLES, '../limits.md'), 'utf8')
    expect(page).toContain(`| \`q\` | Up to ${mapshq.suggest.maxLength} characters |`)
    expect(page).toContain(`| \`limit\` | 1 to ${mapshq.params.maxLimit} results (default ${mapshq.params.defaultLimit}) |`)
    expect(page).toContain(`| \`countries\` | Up to ${mapshq.params.maxCountries} |`)
    expect(page).toContain(`| Suggestions in one session | ${mapshq.session.maxSuggests} |`)
    expect(page).toContain(`| Session idle timeout | ${mapshq.session.idleSeconds} seconds |`)
  })
})

describe('the docs navigation (#118)', () => {
  it('links every sidebar entry to a page that exists', async () => {
    const { default: docs } = await import('../../config/docs')
    const { existsSync } = await import('node:fs')
    const links: string[] = []
    const walk = (items: Array<{ link?: string, items?: unknown[] }>): void => {
      for (const item of items) {
        if (item.link)
          links.push(item.link)
        if (item.items)
          walk(item.items as never)
      }
    }
    walk((docs.markdown?.sidebar?.['/'] ?? []) as never)
    expect(links.length).toBeGreaterThan(20)
    for (const link of links) {
      const page = link === '/' ? 'index' : link.slice(1)
      expect(existsSync(join(EXAMPLES, '..', `${page}.md`)), `${link} has no docs/${page}.md`).toBe(true)
    }
  })

  it('includes only sample files that exist, by region', () => {
    const { readdirSync } = require('node:fs') as typeof import('node:fs')
    const pages = readdirSync(join(EXAMPLES, '..'), { recursive: true }).map(String).filter(p => p.endsWith('.md'))
    let includes = 0
    for (const page of pages) {
      const text = readFileSync(join(EXAMPLES, '..', page), 'utf8')
      for (const [, file, name] of text.matchAll(/^<<< @\/(examples\/[^#\s]+)(?:#([\w-]+))?/gm)) {
        includes++
        const source = file!.replace(/^examples\//, '')
        if (name)
          expect(() => region(source, name)).not.toThrow()
        else
          expect(readFileSync(join(EXAMPLES, source), 'utf8').length).toBeGreaterThan(0)
      }
    }
    expect(includes).toBeGreaterThanOrEqual(4)
  })
})
