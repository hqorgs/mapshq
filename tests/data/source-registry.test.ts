import type { CoverageMatrix, CoverageSource } from '../../database/data/coverage-matrix.schema'
import { beforeAll, describe, expect, it } from 'bun:test'
import { refreshDatabase } from '@stacksjs/testing/database'
import DataSource from '../../app/Models/DataSource'
import { loadSourceCredits } from '../../app/Search/attribution'
import matrixJson from '../../database/data/coverage-matrix.json'
import DataSourceSeeder, { missingAttribution, NO_ATTRIBUTION_LICENCES } from '../../database/seeders/DataSourceSeeder'

const matrix = matrixJson as CoverageMatrix

async function rows() {
  return await DataSource.orderBy('slug', 'asc').get()
}

describe('source registry seeder', () => {
  // A fresh test database runs every migration, which takes longer than bun's default 5 s hook
  // timeout when the file is run alone (`buddy test` allows 15 s).
  beforeAll(async () => {
    await refreshDatabase()
    await new DataSourceSeeder().run()
  }, 60_000)

  it('loads every source that is not blocked for attribution (#44)', async () => {
    const credits = await loadSourceCredits()
    const expected = matrix.sources.filter(s => s.status !== 'blocked').map(s => s.slug).sort()
    expect([...credits.keys()].sort()).toEqual(expected)
    expect(credits.get('overture-us-nad')?.attributionText).toBe('National Address Database (NAD) from the U.S. Department of Transportation')
  })

  it('seeds one row per matrix source', async () => {
    const seeded = await rows()
    expect(seeded.map(r => r.slug)).toEqual(matrix.sources.map(s => s.slug).sort())
  })

  it('leaves the same rows when run again, and restores edited values', async () => {
    const nad = await DataSource.where('slug', 'overture-us-nad').first()
    await nad!.update({ status: 'blocked', attributionText: 'edited' })
    await new DataSourceSeeder().run()
    const seeded = await rows()
    expect(seeded).toHaveLength(matrix.sources.length)
    const restored = await DataSource.where('slug', 'overture-us-nad').first()
    expect(restored?.status).toBe('conditional')
    expect(restored?.attributionText).toBe('National Address Database (NAD) from the U.S. Department of Transportation')
  })

  it('stores licence, credit line and status as the matrix gives them', async () => {
    const bySlug = new Map((await rows()).map(r => [r.slug, r]))
    for (const source of matrix.sources) {
      const row = bySlug.get(source.slug)!
      expect([source.slug, row.country, row.region ?? undefined, row.provider, row.tier, row.status, row.licenseSpdx ?? undefined, row.attributionText, Boolean(row.shareAlike)])
        .toEqual([source.slug, source.country, source.region, source.provider, source.tier, source.status, source.licenseSpdx, source.attributionText, source.shareAlike])
      expect(row.notes).toStartWith(`Licence review ${source.licenceRow}.`)
    }
  })

  it('gives every launch country at least one source row', async () => {
    const countries = new Set((await rows()).map(r => r.country))
    for (const country of matrix.countries) expect([country.code, countries.has(country.code)]).toEqual([country.code, true])
  })

  it('seeds Germany per Land, with Bavaria\'s addresses only from the OSM gap layer and its streets from the state (#25)', async () => {
    const de = (await rows()).filter(r => r.country === 'DE' && r.tier === 'address')
    const overture = de.filter(r => r.provider === 'overture')
    expect(new Set(overture.map(r => r.region)).size).toBe(15)
    expect(overture.some(r => r.region === 'DE-BY')).toBe(false)
    const bavaria = de.filter(r => r.region === 'DE-BY')
    expect(bavaria.map(r => [r.slug, r.provider, r.status])).toEqual([['osm-de-by', 'osm', 'pending']])
    expect((await rows()).filter(r => r.country === 'DE' && r.tier === 'street').map(r => [r.slug, r.region, r.provider, r.status])).toEqual([['basis-dlm-de-by', 'DE-BY', 'national', 'conditional']])
  })

  it('seeds GeoNames, TIGER and the postcode sources', async () => {
    const seeded = await rows()
    expect(seeded.filter(r => r.provider === 'geonames')).toHaveLength(matrix.countries.length)
    expect(seeded.find(r => r.slug === 'tiger-us')?.tier).toBe('street')
    const postcodes = seeded.filter(r => r.tier === 'postcode').map(r => [r.slug, r.status])
    expect(postcodes).toEqual(expect.arrayContaining([['os-code-point-open-gb', 'conditional'], ['ons-postcodes-gb', 'conditional'], ['ons-postcodes-ni', 'blocked']]))
  })

  it('has an attribution text on every source unless its licence is CC0 or public domain', async () => {
    for (const row of await rows()) {
      if (!NO_ATTRIBUTION_LICENCES.has(row.licenseSpdx ?? ''))
        expect([row.slug, (row.attributionText ?? '').trim().length > 0]).toEqual([row.slug, true])
    }
    expect(missingAttribution(matrix.sources)).toEqual([])
    const unattributed = (licenseSpdx: string): CoverageSource => ({ ...matrix.sources[0], licenseSpdx, attributionText: ' ' })
    expect(missingAttribution([{ ...unattributed('CC-BY-4.0'), slug: 'needs-credit' }, unattributed('CC0-1.0')])).toEqual(['needs-credit'])
  })

  // Acceptance criterion for launch: no pending rows. Until counsel reviews the OSM gap layer
  // (licence review S31) its rows are the only pending ones.
  it('has no pending rows other than the OSM gap layer awaiting counsel', async () => {
    const pending = (await rows()).filter(r => r.status === 'pending')
    expect(pending.every(r => r.provider === 'osm' && r.notes?.startsWith('Licence review S31.'))).toBe(true)
  })
})
