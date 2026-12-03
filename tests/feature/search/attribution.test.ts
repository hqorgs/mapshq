import type { CountryAttribution } from '../../../app/Search/attribution'
import { beforeAll, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import DataSource from '../../../app/Models/DataSource'
import { CREDITS_TTL_MS, reloadCredits, setAddressStore, sourceCredits } from '../../../app/Search/runtime'
import { testKey } from '../../fixtures/keys'
import { sampleStore } from '../../fixtures/sample'

interface Body { release: string | null, attribution: string, countries: CountryAttribution[] }

let auth: Record<string, string> = {}
const attribution = (query: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  http.get('/v1/attribution', { query, headers: { ...auth, ...headers } })

describe('GET /v1/attribution (#44)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    await DataSource.create({ slug: 'fr-ban', name: 'Base Adresse Nationale', country: 'FR', provider: 'overture', tier: 'address', licenseSpdx: 'etalab-2.0', licenseUrl: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence', attributionText: 'BAN', shareAlike: false, status: 'approved' })
    await DataSource.create({ slug: 'us-nad', name: 'National Address Database', country: 'US', provider: 'nad', tier: 'address', licenseSpdx: 'CC0-1.0', shareAlike: false, status: 'approved' })
    await DataSource.create({ slug: 'de-absent', name: 'Not in this release', country: 'DE', provider: 'overture', tier: 'address', shareAlike: false, status: 'approved' })
    setAddressStore(sampleStore(), { id: 'r-2026-12', sources: new Set(['fr-ban', 'us-nad']) })
    reloadCredits()
    auth = (await testKey()).headers
  }, 60_000)

  it('lists the sources in the active release, and none that are absent', async () => {
    const res = await attribution()
    expect(res.status).toBe(200)
    const body = await res.json<Body>()
    expect(body.release).toBe('r-2026-12')
    expect(body.countries.map(c => c.country)).toEqual(['FR', 'US'])
    expect(body.countries[0]!.sources[0]).toMatchObject({ slug: 'fr-ban', license: 'etalab-2.0', credit: 'BAN' })
    expect(body.countries[1]!.sources[0]).toMatchObject({ slug: 'us-nad', credit: 'National Address Database' })
    expect(body.attribution).toBe('BAN; National Address Database')
  })

  it('narrows to the requested countries', async () => {
    const body = await (await attribution({ countries: 'us' })).json<Body>()
    expect(body.countries.map(c => c.country)).toEqual(['US'])
    expect(body.attribution).toBe('National Address Database')
  })

  it('answers the compact text form', async () => {
    const res = await attribution({ format: 'text' })
    expect(res.headers.get('content-type')).toContain('text/plain')
    expect(await res.text()).toBe('BAN; National Address Database')
  })

  it('is cacheable, and revalidates with its ETag', async () => {
    const res = await attribution()
    expect(res.headers.get('cache-control')).toContain('max-age')
    const etag = res.headers.get('etag')!
    expect(etag).toBeTruthy()
    expect((await attribution({}, { 'If-None-Match': etag })).status).toBe(304)
  })

  it('shows an edited credit line without a rebuild', async () => {
    const source = await DataSource.where('slug', 'fr-ban').first()
    await source!.update({ attributionText: 'Base Adresse Nationale (BAN)' })
    reloadCredits() // what CREDITS_TTL_MS does on its own in a running server
    const body = await (await attribution()).json<Body>()
    expect(body.attribution).toBe('Base Adresse Nationale (BAN); National Address Database')
  })

  it('re-reads credits once the TTL has passed', () => {
    reloadCredits()
    const first = sourceCredits(1_000)
    expect(sourceCredits(1_000 + CREDITS_TTL_MS - 1)).toBe(first)
    expect(sourceCredits(1_000 + CREDITS_TTL_MS)).not.toBe(first)
  })

  it('fills the dates a credit line asks for from the release (#44)', async () => {
    const source = await DataSource.where('slug', 'us-nad').first()
    await source!.update({ attributionText: 'NAD, updated {updated}' })
    setAddressStore(sampleStore(), { id: 'r-2026-12', sources: new Set(['fr-ban', 'us-nad']), dates: new Map([['us-nad', { version: '2026-11-18.0', updated: '2026-10-30T08:00:00Z' }]]) })
    reloadCredits()
    const body = await (await attribution({ countries: 'US' })).json<Body>()
    expect(body.attribution).toBe('NAD, updated 2026-10-30')
  })

  it('rejects an uncovered country with a problem body', async () => {
    const res = await attribution({ countries: 'ZZ' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ param: 'countries' })
  })
})
