import type { WafRequest } from '@stacksjs/waf'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { Waf } from '@stacksjs/waf'
import { freshBillingState } from '../../fixtures/billing'
import { testProject } from '../../fixtures/keys'

/**
 * The web application firewall (#66): the `security.waf` settings the box
 * deploy hands to rpx, the per-route limits the router enforces, and a replay
 * of the golden queries through the real engine with those settings.
 *
 * The replay needs zig-waf's shared library and an OWASP CRS checkout:
 * ZIG_WAF_LIBRARY (zig-out/lib/ after `zig build` in a zig-waf checkout) and
 * ZIG_WAF_CRS (a coreruleset checkout, the tag zig-waf pins). Without them
 * that block is skipped and says so.
 */

const waf = config.security.waf!
const ROOT = join(import.meta.dir, '..', '..', '..')

/** Every golden query: the address, bilingual and POI sets the release gate runs. */
function goldenQueries(): string[] {
  const out = new Set<string>()
  const sources = [
    ...readdirSync(join(ROOT, 'tests/golden')).filter(f => f.endsWith('.jsonl')).map(f => join(ROOT, 'tests/golden', f)),
    join(ROOT, 'tests/fixtures/poi-golden.jsonl'),
  ]
  for (const file of sources) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim())
        continue
      const row = JSON.parse(line) as { q?: unknown }
      if (typeof row.q === 'string')
        out.add(row.q)
    }
  }
  return [...out]
}

/**
 * Real addresses with the characters the issue names: apostrophes, slashes,
 * `#`, `&`, quotes, non-Latin scripts, and words that are also SQL keywords.
 */
const AWKWARD = [
  'O\'Connell Street Dublin', 'rue de l\'Église 3', 'St. John\'s Rd', 'D\'Arcy Lane', 'O\'Brien\'s Way 12', 'L\'Hospitalet de Llobregat',
  'Route de l\'Aéroport 1, 1215 Genève', 'Tour d\'Argent, Quai de la Tournelle', 'Rue d\'Alésia 1 or 2', 'Cours Mirabeau 1 and 3',
  '1/2 Main St', 'Kärntner Straße 1/3', 'Kurfürstendamm 21 / 22', 'C/ Mayor, 1', 'Plac Defilad 1 /2', 'Calle 50 #12-34', 'Apt #4 12 Elm St', '12 Elm St #4',
  'Avenue de l\'Opéra & Rue Saint-Roch', '5th Ave & 59th St', '1 "Old Mill" Lane', '221B Baker Street', 'P.O. Box 123', '100% Pure Lane', 'Hauptstr. 5; 3. OG',
  'Select Street', 'Union Avenue', 'Drop Lane', 'Exec Road', 'Insert Close', 'Table Mountain Road', 'Order Street 4',
  'Москва Тверская 1', '東京都千代田区丸の内1-1', 'Αθήνα Ερμού 10', 'ul. Świętokrzyska 14 Warszawa', 'Şişli İstanbul', 'Rīga, Brīvības iela 1', 'Ørestads Boulevard 2',
  'Straße des 17. Juni 135', '4-6 Rue du Faubourg Saint-Honoré', '10 Downing St, London SW1A 2AA', 'hauptstraße 1 berlin',
]

/** The other parameters a typeahead sends alongside `q`. */
const PARAMS = [
  '',
  '&proximity=52.52,13.405',
  '&bbox=13.0,52.3,13.8,52.7',
  '&countries=de,fr&language=de&types=address,street&limit=5',
  '&session_token=4c1d7f3e-2b9a-4e8f-9a1b-0c2d3e4f5a6b',
]

describe('WAF settings (#66)', () => {
  it('starts in detection mode at paranoia level 1', () => {
    expect(waf.mode).toBe('detection')
    expect(waf.paranoiaLevel).toBe(1)
    expect(waf.inboundThreshold).toBe(5)
  })

  it('inspects the whole of every body a route accepts', () => {
    const caps = [config.mapshq.verify.maxBodyBytes, config.mapshq.batch.maxBodyBytes]
    for (const cap of caps)
      expect(waf.maxBodyBytes!).toBeGreaterThanOrEqual(cap)
  })

  it('a batch at the row limit fits under the batch body cap', () => {
    const row = { id: '100000', q: '1600 Pennsylvania Avenue NW, Washington, DC 20500', country: 'US' }
    const body = JSON.stringify({ rows: Array.from({ length: config.mapshq.batch.maxRows }, () => row) })
    expect(Buffer.byteLength(body)).toBeLessThan(config.mapshq.batch.maxBodyBytes)
  })

  it('allows every method a route answers, and nothing like TRACE or CONNECT', () => {
    expect(new Set(waf.allowedMethods)).toEqual(new Set(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']))
  })

  it('every exclusion is reviewed: a reason and a path', () => {
    for (const exclusion of waf.exclusions ?? []) {
      expect(exclusion.reason.length).toBeGreaterThan(10)
      expect(exclusion.pathPattern).toBeString()
    }
  })

  it('ships the audit log only when both the URL and the token are set', () => {
    expect(waf.forward === undefined || (waf.forward.url !== '' && waf.forward.token !== '')).toBeTrue()
  })
})

describe('per-route limits on /v1 (#66)', () => {
  let headers: Record<string, string>

  beforeAll(async () => {
    await freshBillingState('waf-limits')
    resetThrottle()
    resetRateLimiters()
    const { projectId } = await testProject('Waf Limits', { plan: 'mapshq_business_monthly' })
    const created = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'waf limits', kind: 'secret', scopes: ['geocode', 'verify', 'batch'] })
    headers = { 'X-MapsHQ-Key': created.plaintext }
  }, 60_000)

  it('a read-only endpoint refuses other methods with 405 and says which it takes', async () => {
    for (const [method, path] of [['post', '/v1/suggest'], ['put', '/v1/search'], ['delete', '/v1/reverse'], ['patch', '/v1/retrieve/mhq:address:1001:1600']] as const) {
      const res = await http[method](path, { headers, body: {} })
      expect({ method, path, status: res.status }).toEqual({ method, path, status: 405 })
      expect(res.headers.get('content-type')).toContain('application/problem+json')
      const allowed = (res.headers.get('allow') ?? '').split(',').map(v => v.trim()).filter(Boolean)
      expect(allowed).toContain('GET')
      expect(allowed).not.toContain('POST')
      const body = await res.json() as { code?: string, status?: number }
      expect(body.code).toBe('method_not_allowed')
      expect(body.status).toBe(405)
    }
  })

  it('a CORS preflight on a read-only endpoint is still answered', async () => {
    const res = await http.options('/v1/suggest', { headers: { 'Origin': 'https://shop.example.com', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-mapshq-key' } })
    expect(res.status).toBeLessThan(300)
    expect(res.headers.get('access-control-allow-methods')).toContain('GET')
  })

  it('verify takes only POST', async () => {
    const res = await http.get('/v1/verify', { headers })
    expect(res.status).toBe(405)
    expect(res.headers.get('content-type')).toContain('application/problem+json')
    const allowed = (res.headers.get('allow') ?? '').split(',').map(v => v.trim()).filter(Boolean)
    expect(allowed).toEqual(['POST'])
    const body = await res.json() as { code?: string, status?: number }
    expect(body.code).toBe('method_not_allowed')
    expect(body.status).toBe(405)
  })

  it('a verify body over the cap is refused with 413 before the action runs', async () => {
    const res = await http.post('/v1/verify', {
      headers,
      body: { line: '1 Main St', city: 'Paris', postalCode: '75001', padding: 'x'.repeat(config.mapshq.verify.maxBodyBytes) },
    })
    expect(res.status).toBe(413)
  })

  it('a verify body under the cap reaches the action', async () => {
    const res = await http.post('/v1/verify', { headers, body: { line: 'x'.repeat(300), city: 'Paris', postalCode: '75001' } })
    // The action's own validation answers, in the problem format.
    expect(res.status).toBe(422)
    expect(res.headers.get('content-type')).toContain('application/problem+json')
  })

  it('a batch body over the cap is refused with 413', async () => {
    const res = await http.post('/v1/batch', { headers, body: { rows: ['1 Main St'], padding: 'x'.repeat(config.mapshq.batch.maxBodyBytes) } })
    expect(res.status).toBe(413)
  })

  it('an over-long query is refused in the problem format, naming q', async () => {
    const res = await http.get('/v1/suggest', { headers, query: { q: 'a'.repeat(5000) } })
    expect(res.status).toBe(400)
    const body = await res.json() as { code: string, param: string, request_id: string }
    expect(body.code).toBe('invalid_parameter')
    expect(body.param).toBe('q')
    expect(body.request_id).toBeString()
  })
})

const library = process.env.ZIG_WAF_LIBRARY
const crs = process.env.ZIG_WAF_CRS
if (!library || !crs)
  console.warn('[waf.test] ZIG_WAF_LIBRARY and ZIG_WAF_CRS are not both set: the golden replay through zig-waf is skipped.')

describe.skipIf(!library || !crs)('golden replay through zig-waf and the CRS (#66)', () => {
  let engine: Waf
  let blocking: Waf

  beforeAll(() => {
    const rules = [join(crs!, 'crs-setup.conf.example'), ...readdirSync(join(crs!, 'rules')).filter(f => f.endsWith('.conf')).sort().map(f => join(crs!, 'rules', f))]
    // The deployed settings, with blocking forced on: a request that would be
    // refused after the switch is what this replay must not find.
    const settings = { ...waf, library, rules }
    engine = new Waf({ ...settings, mode: 'detection' })
    blocking = new Waf({ ...settings, mode: 'blocking' })
  })

  afterAll(() => {
    engine?.close()
    blocking?.close()
  })

  const connection = { clientAddress: '203.0.113.7', clientPort: 51234, serverAddress: '127.0.0.1', serverPort: 3000 }
  const browser: [string, string][] = [
    ['host', 'api.mapshq.org'],
    ['user-agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'],
    ['accept', 'application/json'],
    ['accept-language', 'en-US,en;q=0.9'],
    ['origin', 'https://shop.example.com'],
    ['referer', 'https://shop.example.com/checkout'],
    ['x-mapshq-key', 'mapshq_pk_live_0123456789abcdef0123456789abcdef'],
    ['cf-ipcountry', 'DE'],
    ['x-request-id', '01JF5Q8Z3W9V5T6R7Y8X9A0B1C'],
  ]
  const server: [string, string][] = [
    ['host', 'api.mapshq.org'],
    ['user-agent', 'mapshq-sdk/1.0 (bun)'],
    ['accept', 'application/json'],
    ['content-type', 'application/json'],
    ['x-mapshq-key', 'mapshq_sk_live_0123456789abcdef0123456789abcdef'],
  ]
  const get = (uri: string): WafRequest => ({ ...connection, method: 'GET', uri, headers: browser })
  const post = (uri: string, body: unknown): WafRequest => ({ ...connection, method: 'POST', uri, headers: server, body: JSON.stringify(body) })

  function flagged(requests: Array<[string, WafRequest]>): Array<{ label: string, ruleId?: number }> {
    const out: Array<{ label: string, ruleId?: number }> = []
    for (const [label, request] of requests) {
      const decision = blocking.inspect(request)
      if (decision.matched)
        out.push({ label, ruleId: decision.ruleId })
    }
    return out
  }

  const queries = [...goldenQueries(), ...AWKWARD]

  it('covers the golden set', () => {
    expect(queries.length).toBeGreaterThan(250)
  })

  it('no suggest or search request for a golden query would be blocked', () => {
    const requests: Array<[string, WafRequest]> = []
    for (const path of ['/v1/suggest', '/v1/search']) {
      for (const q of queries) {
        for (const params of PARAMS)
          requests.push([`${path} ${q}${params}`, get(`${path}?q=${encodeURIComponent(q)}${params}`)])
      }
    }
    expect(flagged(requests)).toEqual([])
  })

  it('no verify body or batch body built from them would be blocked', () => {
    const requests: Array<[string, WafRequest]> = queries.map(q => [`verify ${q}`, post('/v1/verify', { line: q, city: 'Paris', postalCode: '75001', country: 'FR' })])
    requests.push(['batch', post('/v1/batch', { rows: queries.map((q, i) => ({ id: String(i), q })), countries: ['FR', 'DE'] })])
    expect(flagged(requests)).toEqual([])
  })

  it('nor would retrieve, reverse, a preflight or a batch cancel', () => {
    expect(flagged([
      ['retrieve', get('/v1/retrieve/mhq%3Aaddress%3A1001%3A1600')],
      ['reverse', get('/v1/reverse?lat=52.52&lng=13.405&types=address&limit=3')],
      ['preflight', { ...get('/v1/suggest?q=berlin'), method: 'OPTIONS', headers: [...browser, ['access-control-request-method', 'GET'], ['access-control-request-headers', 'x-mapshq-key']] }],
      ['cancel', { ...get('/v1/batch/0193a7c2-1111-4222-8333-944455556666'), method: 'DELETE', headers: server }],
    ])).toEqual([])
  })

  it('still catches attacks sent as a query', () => {
    for (const attack of ['1\' OR \'1\'=\'1', '<script>alert(document.cookie)</script>', '../../../../etc/passwd', '; cat /etc/passwd'])
      expect({ attack, enforced: blocking.inspect(get(`/v1/suggest?q=${encodeURIComponent(attack)}`)).enforced }).toEqual({ attack, enforced: true })
  })

  it('refuses a method outside the allowed list', () => {
    expect(blocking.inspect({ ...get('/v1/suggest?q=berlin'), method: 'TRACE' }).enforced).toBeTrue()
  })

  it('in detection mode it reports the match with its rule id and refuses nothing', () => {
    const decision = engine.inspect(get(`/v1/suggest?q=${encodeURIComponent('1\' OR \'1\'=\'1')}`))
    expect(decision.matched).toBeTrue()
    expect(decision.enforced).toBeFalse()
    expect(decision.ruleId).toBeNumber()
  })
})
