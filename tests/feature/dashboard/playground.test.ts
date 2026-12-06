import type { DebugEntry, PlaygroundQuery, PlaygroundResult } from '../../../resources/components/PlaygroundState'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { beforeAll, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import {
  bboxFromCorners,
  checkRanking,
  clampLimit,
  curlCommand,
  decodeShare,
  describeRequest,
  describeRetrieve,
  emptyQuery,
  encodeShare,
  expectedRelevance,
  parseBbox,
  parseCountries,
  parseLatLng,
  parseServerTiming,
  playgroundPath,
  requestUrl,
  tsMapsSnippet,
} from '../../../resources/components/PlaygroundState'
import { freshBillingState } from '../../fixtures/billing'
import { featureProject, testKey } from '../../fixtures/keys'

/**
 * The dashboard playground (#124): what the page sends, shows and shares.
 * The rules live in resources/components/PlaygroundState.ts, which the page
 * imports; the ranking checks also run against the real `/v1/suggest` debug
 * output, so the inspector and app/Search/rank.ts cannot drift apart.
 */

const limits = { maxLimit: 10, maxCountries: 10 }

function everything(mode: PlaygroundQuery['mode']): PlaygroundQuery {
  return {
    ...emptyQuery(mode),
    q: '1600 pennsy',
    countries: ['US', 'CA'],
    proximity: { lat: 38.8977, lng: -77.0365 },
    bbox: [-77.12, 38.8, -76.91, 38.99],
    language: 'en',
    types: ['address', 'street'],
    limit: 3,
    sessionToken: '6f1c2c4e-8f8a-4c43-9b3f-2f7c1d2b9a10',
    point: { lat: 40.4443, lng: -79.9936 },
    address: { line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500', region: 'DC', country: 'US' },
  }
}

function params(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams)
}

describe('request panel (#124): every documented parameter reaches the request', () => {
  it('writes suggest with q, limit, proximity, countries, bbox, language, types and session_token', () => {
    const request = describeRequest(everything('suggest'))
    const url = requestUrl(request)
    expect(url.startsWith('https://api.mapshq.org/v1/suggest?')).toBe(true)
    expect(params(url)).toEqual({
      q: '1600 pennsy',
      limit: '3',
      lat: '38.8977',
      lng: '-77.0365',
      countries: 'us,ca',
      bbox: '-77.12,38.8,-76.91,38.99',
      language: 'en',
      types: 'address,street',
      session_token: '6f1c2c4e-8f8a-4c43-9b3f-2f7c1d2b9a10',
    })
  })

  it('writes search with the same parameters but never a session', () => {
    const url = requestUrl(describeRequest(everything('search')))
    expect(url.startsWith('https://api.mapshq.org/v1/search?')).toBe(true)
    expect(params(url)).toMatchObject({ q: '1600 pennsy', limit: '3', countries: 'us,ca', types: 'address,street' })
    expect(params(url).session_token).toBeUndefined()
  })

  it('writes reverse from the clicked point, with limit and language only', () => {
    expect(params(requestUrl(describeRequest(everything('reverse'))))).toEqual({ lat: '40.4443', lng: '-79.9936', limit: '3', language: 'en' })
  })

  it('writes verify as a JSON body', () => {
    const request = describeRequest(everything('verify'))
    expect(request).toMatchObject({ method: 'POST', operation: 'verify', params: [] })
    expect(request.body).toEqual({
      line: '1600 Pennsylvania Ave NW',
      city: 'Washington',
      postalCode: '20500',
      region: 'DC',
      country: 'US',
      language: 'en',
      bbox: [-77.12, 38.8, -76.91, 38.99],
      countries: ['us', 'ca'],
    })
  })

  it('writes retrieve for a chosen suggestion, ending its session', () => {
    const url = requestUrl(describeRetrieve('mhq:address:1001:1600', everything('suggest')))
    expect(url).toBe('https://api.mapshq.org/v1/retrieve/mhq%3Aaddress%3A1001%3A1600?language=en&session_token=6f1c2c4e-8f8a-4c43-9b3f-2f7c1d2b9a10')
  })

  it('leaves out what was not set', () => {
    expect(requestUrl(describeRequest({ ...emptyQuery('search'), q: 'berlin' }))).toBe('https://api.mapshq.org/v1/search?q=berlin')
  })

  it('writes curl with the key from $MAPSHQ_KEY, quoting the shell safely', () => {
    const get = curlCommand(describeRequest({ ...emptyQuery('search'), q: 'O\'Hare' }))
    expect(get).toBe(`curl 'https://api.mapshq.org/v1/search?q=O%27Hare' \\\n  -H "X-MapsHQ-Key: $MAPSHQ_KEY"`)
    const post = curlCommand(describeRequest({ ...everything('verify'), address: { line: 'Rue d\'Alsace 1', city: 'Paris', postalCode: '75010', region: '', country: '' } }))
    expect(post).toContain(`curl -X POST 'https://api.mapshq.org/v1/verify'`)
    expect(post).toContain(`-H 'Content-Type: application/json'`)
    expect(post).toContain(`"line":"Rue d'\\''Alsace 1"`)
    expect(`${get}${post}`).not.toMatch(/mapshq_(sk|pk)_/)
  })

  it('writes the ts-maps call with every option', () => {
    expect(tsMapsSnippet(everything('suggest'))).toBe([
      `import { MapsHQGeocoder } from 'ts-maps/services'`,
      '',
      `const geocoder = new MapsHQGeocoder({ apiKey: process.env.MAPSHQ_KEY! })`,
      `const suggestions = await geocoder.suggest('1600 pennsy', {`,
      `  limit: 3,`,
      `  proximity: { lat: 38.8977, lng: -77.0365 },`,
      `  bbox: [-77.12, 38.8, -76.91, 38.99],`,
      `  countries: ['us', 'ca'],`,
      `  language: 'en',`,
      `  types: ['address', 'street'],`,
      `  sessionToken: '6f1c2c4e-8f8a-4c43-9b3f-2f7c1d2b9a10',`,
      `})`,
    ].join('\n'))
    expect(tsMapsSnippet(everything('reverse'))).toContain(`geocoder.reverse({ lat: 40.4443, lng: -79.9936 }, {\n  limit: 3,\n  language: 'en',\n})`)
    expect(tsMapsSnippet(everything('suggest'), 'mhq:street:1002')).toContain(`geocoder.retrieve('mhq:street:1002', {`)
    const verify = tsMapsSnippet(everything('verify'))
    expect(verify).toContain(`import { MapsHQAddressVerifier } from 'ts-maps/services'`)
    expect(verify).toContain(`verifier.verify({ line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500', region: 'DC', country: 'US' }, {`)
    expect(tsMapsSnippet({ ...emptyQuery('search'), q: 'it\'s' })).toContain(`geocoder.search('it\\'s')`)
  })

  it('runs through the dashboard by key and project id, with debug, never a key', () => {
    const path = playgroundPath(describeRequest(everything('suggest')), { project: 'proj-uuid', key: 'key-uuid' })
    expect(path.startsWith('/api/playground/suggest?')).toBe(true)
    const sent = params(`https://x${path}`)
    expect(sent).toMatchObject({ q: '1600 pennsy', project: 'proj-uuid', key: 'key-uuid', debug: '1' })
    expect(playgroundPath(describeRetrieve('mhq:street:1002', emptyQuery()), { project: 'p', key: 'k' })).toBe('/api/playground/retrieve/mhq%3Astreet%3A1002?project=p&key=k&debug=1')
  })
})

describe('share link (#124)', () => {
  it('carries every parameter and reproduces the query', () => {
    for (const mode of ['suggest', 'search', 'reverse', 'verify'] as const) {
      const query = everything(mode)
      const back = decodeShare(encodeShare(query), limits)
      expect(describeRequest(back)).toEqual(describeRequest({ ...query, sessionToken: '' }))
    }
  })

  it('never carries the key, the project or the session token', () => {
    const link = encodeShare(everything('suggest'))
    expect(link).not.toContain('session_token')
    expect(link).not.toContain('6f1c2c4e')
    expect(Object.keys(Object.fromEntries(new URLSearchParams(link)))).not.toContain('key')
    const opened = decodeShare('?mode=suggest&q=x&key=mapshq_sk_abc&project=p1&session_token=t&debug=1', limits)
    expect(JSON.stringify(opened)).not.toMatch(/mapshq_sk_abc|p1|"t"/)
    expect(opened.sessionToken).toBe('')
  })

  it('drops what is out of range rather than sending it', () => {
    const opened = decodeShare({ mode: 'nope', limit: '50', proximity: '95,10', bbox: '1,2,3', types: 'address,planet', countries: 'us, gb, usa, 1', language: 'en_US!' }, limits)
    expect(opened.mode).toBe('suggest')
    expect(opened.limit).toBe(10)
    expect(opened.proximity).toBeNull()
    expect(opened.bbox).toBeNull()
    expect(opened.types).toEqual(['address'])
    expect(opened.countries).toEqual(['US', 'GB'])
    expect(opened.language).toBe('')
  })
})

describe('parameter parsing (#124)', () => {
  it('reads coordinates, boxes, countries and limits', () => {
    expect(parseLatLng(' 38.9 , -77.03 ')).toEqual({ lat: 38.9, lng: -77.03 })
    expect(parseLatLng('38.9')).toBeNull()
    expect(parseBbox('-77.1,38.8,-76.9,39')).toEqual([-77.1, 38.8, -76.9, 39])
    expect(parseBbox('-77.1,39,-76.9,38')).toBeNull()
    expect(bboxFromCorners({ lat: 39, lng: -76.9 }, { lat: 38.8, lng: -77.1 })).toEqual([-77.1, 38.8, -76.9, 39])
    expect(parseCountries('us ca,US mx', 2)).toEqual(['US', 'CA'])
    expect(clampLimit('0', 10)).toBe(1)
    expect(clampLimit('12', 10)).toBe(10)
    expect(clampLimit('', 10)).toBeNull()
  })

  it('reads Server-Timing stage by stage', () => {
    expect(parseServerTiming('parse;dur=1.0, tier1;dur=0.4, tier2;dur=0.5, rank;dur=0.3, format;dur=0.4')).toEqual([
      { name: 'parse', ms: 1 },
      { name: 'tier1', ms: 0.4 },
      { name: 'tier2', ms: 0.5 },
      { name: 'rank', ms: 0.3 },
      { name: 'format', ms: 0.4 },
    ])
    expect(parseServerTiming(null)).toEqual([])
  })
})

describe('ranking inspector checks (#124)', () => {
  const buckets = 6
  const entry = (id: string, tier: number, blend: number, extra: Partial<DebugEntry> = {}): DebugEntry => ({ id, bucket: Math.floor(tier / 2), tier, number: 0, distance: 0, importance: 0, blend, ...extra })
  const result = (e: DebugEntry): PlaygroundResult => ({ text: e.id, relevance: expectedRelevance(e, buckets), properties: { id: e.id } })

  it('accepts parts that give every relevance and the order', () => {
    const entries = [
      entry('a', 11, 0.9, { number: 1, distance: 0.8, importance: 0.9, shares: [{ part: 'number', weight: 0.5 }, { part: 'distance', weight: 0.3 }, { part: 'importance', weight: 0.2 }] }),
      entry('b', 11, 0.2),
      entry('c', 10, 0.99),
    ]
    entries[0]!.blend = (0.5 * 1 + 0.3 * 0.8 + 0.2 * 0.9) / 1
    expect(checkRanking(entries.map(result), [...entries].reverse(), buckets)).toEqual({ consistent: true, problems: [] })
  })

  it('names a result its parts do not explain', () => {
    const a = entry('a', 10, 0.5)
    const b = entry('b', 11, 0.5)
    const check = checkRanking([result(a), { ...result(b), relevance: 0.1 }, { text: 'c', properties: { id: 'c' } }], [a, b], buckets)
    expect(check.consistent).toBe(false)
    expect(check.problems).toEqual([
      '#2: tier and blend give 0.9583333333333334, the result says 0.1',
      '#2 outranks the result above it',
      '#3 has no score parts',
    ])
  })

  it('catches shares that do not add up to the blend', () => {
    const e = entry('a', 11, 0.4, { number: 1, importance: 0, shares: [{ part: 'number', weight: 0.5 }, { part: 'importance', weight: 0.5 }] })
    expect(checkRanking([result(e)], [e], buckets).problems).toEqual(['#1: shares add up to 0.5, not the blend 0.4'])
  })
})

describe('the engine the inspector explains (#124)', () => {
  beforeAll(async () => {
    await freshBillingState('playground')
  }, 60_000)

  it('gives each result the relevance its tier and blend make, in order', async () => {
    const { headers } = await testKey(['geocode', 'debug'])
    for (const q of ['1600 pennsy', 'pennsylvania', 'hauptstr berlin']) {
      const res = await http.get('/v1/suggest', { query: { q, debug: '1', lat: '38.9', lng: '-77.03' }, headers })
      expect(res.status).toBe(200)
      const body = await res.json() as { results: PlaygroundResult[], debug: DebugEntry[] }
      expect(body.debug.length).toBe(body.results.length)
      body.results.forEach((r, i) => {
        expect(expectedRelevance(body.debug[i]!, config.mapshq.rank.buckets)).toBeCloseTo(r.relevance!, 12)
        if (i > 0)
          expect(body.debug[i]!.tier * 2 + body.debug[i]!.blend).toBeLessThanOrEqual(body.debug[i - 1]!.tier * 2 + body.debug[i - 1]!.blend)
      })
    }
  })

  it('leaves debug data out for a key that may not see it', async () => {
    const { projectId } = await featureProject()
    const { plaintext } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'playground browser', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://shop.example'] })
    const res = await http.get('/v1/suggest', { query: { q: '1600 pennsy', debug: '1' }, headers: { 'X-MapsHQ-Key': plaintext, 'Origin': 'https://shop.example' } })
    expect(res.status).toBe(200)
    const body = await res.json() as { results: unknown[], debug?: unknown }
    expect(body.results.length).toBeGreaterThan(0)
    expect(body.debug).toBeUndefined()
  })
})
