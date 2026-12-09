import { describe, expect, it } from 'bun:test'
import { edgeKeyOf, edgeOriginAllowed, fromBrowser, planEdgeRequest, requestOriginOf } from '../../../app/Edge/request'

const API = 'https://api.mapshq.org'

function plan(path: string, method = 'GET') {
  return planEdgeRequest(method, new URL(path, API))
}

describe('planEdgeRequest (#62)', () => {
  it('caches suggest and search, forwarding a canonical query', () => {
    const p = plan('/v1/suggest?q=%20Main%20%20St&limit=5&countries=US')
    expect(p).toEqual({ cacheable: true, endpoint: 'suggest', forward: 'countries=US&limit=5&q=main+st', cacheQuery: 'countries=US&limit=5&q=main+st', asksForPois: false })
    expect(plan('/v1/search?q=10+Downing+St').cacheable).toBe(true)
  })

  it('gives requests that differ only in case, spacing or parameter order one key', () => {
    const a = plan('/v1/suggest?q=Rue+de+Rivoli&limit=5')
    const b = plan('/v1/suggest?limit=5&q=rue%20de%20%20rivoli%20')
    expect(a.cacheable && b.cacheable && a.cacheQuery === b.cacheQuery).toBe(true)
  })

  it('keeps the session token in the forwarded query but out of the cache key, and drops the key from both', () => {
    const p = plan('/v1/suggest?q=main&session_token=abc&key=mapshq_pk_x')
    expect(p.cacheable && p.forward).toBe('q=main&session_token=abc')
    expect(p.cacheable && p.cacheQuery).toBe('q=main')
  })

  it('rounds proximity to 0.001 degrees, and forwards the rounded point', () => {
    const a = plan('/v1/suggest?q=main&proximity=52.52014,13.40491')
    const b = plan('/v1/suggest?q=main&proximity=52.5204,13.4046')
    expect(a.cacheable && a.forward).toBe('proximity=52.52%2C13.405&q=main')
    expect(a.cacheable && b.cacheable && a.cacheQuery === b.cacheQuery).toBe(true)
    expect(plan('/v1/search?q=main&lat=-0.0001&lng=10.12345').cacheable && plan('/v1/search?q=main&lat=-0.0001&lng=10.12345')).toMatchObject({ forward: 'lat=0&lng=10.123&q=main' })
  })

  it('leaves to the origin what is not the shared answer, or not its business to judge', () => {
    expect(plan('/v1/suggest?q=main', 'POST')).toEqual({ cacheable: false, reason: 'method' })
    expect(plan('/v1/reverse?lat=1&lng=2')).toEqual({ cacheable: false, reason: 'path' })
    expect(plan('/v1/suggest?q=main&debug=1')).toEqual({ cacheable: false, reason: 'debug' })
    expect(plan('/v1/search?q=main&permanent=true')).toEqual({ cacheable: false, reason: 'permanent' })
    expect(plan('/v1/search?q=main&format=geojson')).toEqual({ cacheable: false, reason: 'format' })
    expect(plan('/v1/suggest?q=main&fields=id,text')).toEqual({ cacheable: false, reason: 'fields' })
    expect(plan('/v1/suggest?q=main&proximity=IP')).toEqual({ cacheable: false, reason: 'proximity_ip' })
    expect(plan('/v1/suggest?q=main&limit=1&limit=2')).toEqual({ cacheable: false, reason: 'repeated_param' })
    expect(plan('/v1/suggest?q=%20%20')).toEqual({ cacheable: false, reason: 'empty_query' })
    expect(plan('/v1/suggest')).toEqual({ cacheable: false, reason: 'empty_query' })
    expect(plan(`/v1/suggest?q=${'a'.repeat(201)}`)).toEqual({ cacheable: false, reason: 'long_query' })
    expect(plan('/v1/suggest?q=main&proximity=0x10,1')).toEqual({ cacheable: false, reason: 'invalid_point' })
    expect(plan('/v1/suggest?q=main&proximity=1')).toEqual({ cacheable: false, reason: 'invalid_point' })
    expect(plan('/v1/search?q=main&lat=1e2&lng=1')).toEqual({ cacheable: false, reason: 'invalid_point' })
  })

  it('notes requests for points of interest', () => {
    expect(plan('/v1/suggest?q=cafe&types=address,POI')).toMatchObject({ asksForPois: true })
    expect(plan('/v1/suggest?q=cafe&categories=coffee')).toMatchObject({ asksForPois: true })
    expect(plan('/v1/suggest?q=cafe&types=address')).toMatchObject({ asksForPois: false })
  })
})

describe('edgeKeyOf (#62)', () => {
  const url = (q = '') => new URL(`/v1/suggest?q=a${q}`, API)

  it('reads the header first, then a MapsHQ bearer token, then a publishable key in the URL', () => {
    expect(edgeKeyOf(new Headers({ 'X-MapsHQ-Key': ' mapshq_sk_1 ' }), url('&key=mapshq_pk_2'))).toEqual({ key: 'mapshq_sk_1', from: 'header' })
    expect(edgeKeyOf(new Headers({ Authorization: 'Bearer mapshq_sk_3' }), url())).toEqual({ key: 'mapshq_sk_3', from: 'authorization' })
    expect(edgeKeyOf(new Headers(), url('&key=mapshq_pk_2'))).toEqual({ key: 'mapshq_pk_2', from: 'query' })
  })

  it('ignores a bearer token that is not a MapsHQ key, a secret key in the URL, and a repeated key', () => {
    expect(edgeKeyOf(new Headers({ Authorization: 'Bearer eyJhbGciOi' }), url())).toBeNull()
    expect(edgeKeyOf(new Headers(), url('&key=mapshq_sk_1'))).toBeNull()
    expect(edgeKeyOf(new Headers(), url('&key=mapshq_pk_1&key=mapshq_pk_2'))).toBeNull()
  })
})

describe('origin checks at the edge (#62)', () => {
  it('reads Origin, else the Referer\'s origin, and treats `null` as none', () => {
    expect(requestOriginOf(new Headers({ Origin: 'https://Shop.Example' }))).toBe('https://shop.example')
    expect(requestOriginOf(new Headers({ Referer: 'https://shop.example/checkout?x=1' }))).toBe('https://shop.example')
    expect(requestOriginOf(new Headers({ Origin: 'null', Referer: 'https://shop.example/' }))).toBeNull()
    expect(requestOriginOf(new Headers())).toBeNull()
  })

  it('matches exact origins, subdomain wildcards and *, as the origin does', () => {
    expect(edgeOriginAllowed('https://shop.example', ['https://shop.example/'])).toBe(true)
    expect(edgeOriginAllowed('https://a.example.com', ['https://*.example.com'])).toBe(true)
    expect(edgeOriginAllowed('https://example.com', ['https://*.example.com'])).toBe(false)
    expect(edgeOriginAllowed('http://a.example.com', ['https://*.example.com'])).toBe(false)
    expect(edgeOriginAllowed('https://evil.example', ['https://shop.example'])).toBe(false)
    expect(edgeOriginAllowed('https://any.example', ['*'])).toBe(true)
  })

  it('knows a browser by its Origin or fetch metadata', () => {
    expect(fromBrowser(new Headers({ 'Sec-Fetch-Mode': 'cors' }))).toBe(true)
    expect(fromBrowser(new Headers({ Origin: 'https://shop.example' }))).toBe(true)
    expect(fromBrowser(new Headers({ 'User-Agent': 'curl/8' }))).toBe(false)
  })
})
