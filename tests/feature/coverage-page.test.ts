import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { config, installRequestContext } from '@stacksjs/config'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import matrix from '../../database/data/coverage-matrix.json'
import schema from '../../docs/api/coverage.schema.json'
import { clearCountryExamples } from '../../app/Coverage/examples'
import { clearCoverageReport } from '../../app/Coverage/report'
import { COUNTRY_SHAPES_FILE, countryShapes } from '../../app/Data/CountryShapes'
import CountryCoverage from '../../app/Models/CountryCoverage'
import DataSource from '../../app/Models/DataSource'
import IndexBuild from '../../app/Models/IndexBuild'
import { streetIndex } from '../../app/Search/engine'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { regionCoverage } from '../../app/Coverage/regions'
import { writePointer } from '../../app/Search/release'
import { reloadCredits, setAddressStore } from '../../app/Search/runtime'
import { testKey } from '../fixtures/keys'
import { activateSampleRelease } from '../fixtures/release'
import { validateSchema } from '../fixtures/json-schema'

/**
 * The public coverage page and its JSON (#128): every launch country with a
 * level, counts and sources that match the live release's coverage rows; the
 * matrix's known gaps; licences and credit lines for every source shown; a
 * blocked source shown as not covered; the release id and refresh date from
 * the release pointer, changing on a swap without a deploy.
 */

interface ReportCountry {
  code: string
  name: string
  group: string
  level: string
  addressPoints: number
  streets: number
  sources: Array<{ slug: string, license: string | null, credit: string }>
  knownGaps: string[]
  roundTrip: { sampled: number, top1: number, top5: number, levelVerified: boolean } | null
  regionCoverage: Array<{ code: string, name: string, addresses: number, homes: number, ratio: number, streets?: number, streetsWithoutAddresses?: number, level?: string }>
  updatedAt: string | null
}
interface Report {
  release: string | null
  refreshedAt: string | null
  attribution: string
  countries: ReportCountry[]
  reportProblem: { url: string }
}

const MATRIX = matrix as { countries: Array<{ code: string, knownGaps?: string[] }> }
const FINISHED = '2026-11-20 08:30:00'

async function seedBuild(release: string, rows: Array<{ country: string, level: string, sources: string[], addressPoints?: number, streets?: number, places?: number, roundTrip?: object, regions?: object | null }>) {
  const build = await IndexBuild.create({ release, status: 'published', finishedAt: FINISHED })
  for (const row of rows) {
    await CountryCoverage.create({
      indexBuildId: build.id,
      country: row.country,
      level: row.level,
      sources: JSON.stringify(row.sources),
      addressPoints: row.addressPoints ?? 0,
      streets: row.streets ?? 0,
      places: row.places ?? 0,
      postcodes: 0,
      ...(row.regions ? { regions: JSON.stringify(row.regions) } : {}),
      ...(row.roundTrip ? { roundTrip: JSON.stringify(row.roundTrip) } : {}),
    })
  }
}

function goLive(release: string) {
  setAddressStore(null, { id: release, sources: new Set(['overture-fr', 'overture-us-nad', 'geonames-pt', 'osm-gb']) })
}

async function report(): Promise<Report> {
  const res = await http.get('/api/coverage.json')
  expect(res.status).toBe(200)
  return await res.json() as Report
}

const byCode = (r: Report, code: string) => r.countries.find(c => c.code === code)!

/**
 * A page as the server renders it, with the app's own stx config, and the
 * status its server script set (`notFound()`). The router serves views
 * through the same render; tests call it directly, as the other page tests do.
 */
async function page(view: string, params: Record<string, string> = {}): Promise<{ status: number, html: string }> {
  const context: Record<string, unknown> = { params }
  const html = await renderTemplate(resolve('resources/views', view), { options: await loadStxConfig(), context })
  return { status: Number(context.__stxResponseStatus ?? 200), html }
}

describe('public coverage (#128)', () => {
  const pointerBefore = config.mapshq.release.pointer
  const goldenDirBefore = config.mapshq.golden.dir
  const scratch = mkdtempSync(join(tmpdir(), 'coverage-page-'))
  let auth: Record<string, string> = {}
  let restoreIndex: () => Promise<void> = async () => {}

  beforeAll(async () => {
    await refreshDatabase()
    resetThrottle()

    await DataSource.create({ slug: 'overture-fr', name: 'Base Adresse Nationale', country: 'FR', provider: 'overture', tier: 'address', status: 'approved', licenseSpdx: 'etalab-2.0', licenseUrl: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/', attributionText: 'Base Adresse Nationale (adresse.data.gouv.fr), Licence Ouverte 2.0' })
    await DataSource.create({ slug: 'overture-us-nad', name: 'National Address Database', country: 'US', provider: 'overture', tier: 'address', status: 'approved', licenseName: 'Public domain', attributionText: 'U.S. Department of Transportation, National Address Database' })
    await DataSource.create({ slug: 'geonames-pt', name: 'GeoNames', country: 'PT', provider: 'geonames', tier: 'place', status: 'approved', licenseSpdx: 'CC-BY-4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', attributionText: 'GeoNames (geonames.org), CC BY 4.0' })
    await DataSource.create({ slug: 'osm-gb', name: 'OpenStreetMap', country: 'GB', provider: 'osm', tier: 'address', status: 'blocked', licenseSpdx: 'ODbL-1.0', shareAlike: true, attributionText: '© OpenStreetMap contributors' })

    await DataSource.create({ slug: 'overture-de-be', name: 'Berlin addresses', country: 'DE', provider: 'overture', tier: 'address', status: 'approved', licenseSpdx: 'CC-BY-4.0', attributionText: 'Berlin' })
    await DataSource.create({ slug: 'basis-dlm-de-by', name: 'ATKIS Basis-DLM: streets of Bavaria', country: 'DE', provider: 'national', tier: 'street', status: 'conditional', licenseSpdx: 'CC-BY-4.0', attributionText: 'Bayerische Vermessungsverwaltung' })
    await DataSource.create({ slug: 'geonames-se', name: 'GeoNames: Sweden', country: 'SE', provider: 'geonames', tier: 'place', status: 'conditional', licenseSpdx: 'CC-BY-4.0', attributionText: 'GeoNames (geonames.org), CC BY 4.0' })
    await DataSource.create({ slug: 'overture-business-se', name: 'Overture Maps business addresses: Sweden', country: 'SE', provider: 'overture', tier: 'address', status: 'conditional', licenseName: 'CDLA-Permissive-2.0', attributionText: 'Overture Maps Foundation' })

    await seedBuild('cov-r1', [
      { country: 'FR', level: 'rooftop', sources: ['overture-fr'], addressPoints: 26_000_000, streets: 1_200_000, roundTrip: { country: 'FR', level: 'rooftop', kind: 'address', sampled: 2000, variants: { full: { queries: 2000, top1: 0.962, top5: 0.991 } }, confidence: { rooftop: 1900, interpolated: 24 }, threshold: { top1: 0.9, top5: 0.97 }, passed: true, levelVerified: true, misses: [] } },
      { country: 'US', level: 'rooftop', sources: ['overture-us-nad'], addressPoints: 90_000_000, streets: 9_000_000, regions: regionCoverage('US', { TX: 12_150_000, VT: 34_000 }) },
      { country: 'PT', level: 'place', sources: ['geonames-pt'], places: 4_000 },
      // Rows that name only a source the licence review blocked; its stored round trip is not shown.
      { country: 'GB', level: 'rooftop', sources: ['osm-gb'], addressPoints: 29_000_000, streets: 800_000, roundTrip: { sampled: 10, variants: { full: { queries: 10, top1: 1, top5: 1 } }, levelVerified: true } },
      // A country outside the launch matrix that a build happened to produce.
      { country: 'AD', level: 'street', sources: ['overture-fr'], streets: 900 },
    ])
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    // First: activating the sample release closes the runtime, which forgets
    // the live release a goLive() before it would have installed, and points
    // the release pointer nowhere for as long as it is active.
    restoreIndex = await activateSampleRelease(index, 'cov-sample')
    // A pointer of this file's own, so a developer's local release never leaks in.
    config.mapshq.release.pointer = join(scratch, 'current.json')
    // The sample release's own golden rows (tests/golden/sample.jsonl, whose ids
    // only the fixture has), as the per-country file the examples read.
    const goldenDir = join(scratch, 'golden')
    mkdirSync(goldenDir, { recursive: true })
    const sampleRows = readFileSync(resolve(import.meta.dir, '../golden/sample.jsonl'), 'utf8').split('\n').filter(l => l.includes('"country":"FR"'))
    writeFileSync(join(goldenDir, 'fr.jsonl'), `${sampleRows.join('\n')}\n`)
    config.mapshq.golden.dir = goldenDir
    goLive('cov-r1')
    reloadCredits()
    clearCoverageReport()
    clearCountryExamples()
    auth = (await testKey(['geocode'])).headers
  }, 120_000)

  afterAll(async () => {
    await restoreIndex()
    config.mapshq.release.pointer = pointerBefore
    config.mapshq.golden.dir = goldenDirBefore
    setAddressStore(null, undefined)
    clearCoverageReport()
    clearCountryExamples()
    reloadCredits()
  })

  it('validates against the published schema', async () => {
    const body = await report()
    expect(validateSchema(schema as never, body)).toEqual([])
    const res = await http.get('/api/coverage.schema.json')
    expect(res.status).toBe(200)
    expect((await res.json() as { $id: string }).$id).toBe((schema as { $id: string }).$id)
    const qa = await http.get('/api/coverage-qa.schema.json')
    expect(qa.status).toBe(200)
    expect((await qa.json() as { $id: string }).$id).toBe('https://mapshq.org/api/coverage-qa.schema.json')
  })

  it('lists every launch country, with the live release\'s level and counts', async () => {
    const body = await report()
    expect(body.release).toBe('cov-r1')
    expect(body.refreshedAt).toBe('2026-11-20T08:30:00.000Z')
    for (const { code } of MATRIX.countries)
      expect(body.countries.some(c => c.code === code)).toBe(true)

    const fr = byCode(body, 'FR')
    expect(fr).toMatchObject({ name: 'France', group: 'europe-overture', level: 'rooftop', addressPoints: 26_000_000, streets: 1_200_000, updatedAt: '2026-11-20T08:30:00.000Z' })
    expect(fr.sources.map(s => s.slug)).toEqual(['overture-fr'])
    expect(fr.roundTrip).toEqual({ sampled: 2000, top1: 0.962, top5: 0.991, levelVerified: true })
    expect(byCode(body, 'US').roundTrip).toBeNull()
    expect(byCode(body, 'PT').level).toBe('place')
    expect(byCode(body, 'AD')).toMatchObject({ name: 'Andorra', group: 'other', level: 'street' })
    // Sorted by name, as the page shows them.
    const names = body.countries.map(c => c.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')))
  })

  it('shows a country filled only from a blocked source as not covered, and says why', async () => {
    const gb = byCode(await report(), 'GB')
    expect(gb.level).toBe('not_covered')
    expect(gb.addressPoints).toBe(0)
    expect(gb.streets).toBe(0)
    expect(gb.sources).toEqual([])
    expect(gb.roundTrip).toBeNull()
    expect(gb.knownGaps.some(g => g.includes('licence review') && g.includes('OpenStreetMap'))).toBe(true)
  })

  it('states the matrix\'s known gaps, and a launch country the release has no data for', async () => {
    const body = await report()
    for (const planned of MATRIX.countries) {
      const shown = byCode(body, planned.code)
      for (const gap of planned.knownGaps ?? [])
        expect(shown.knownGaps).toContain(gap)
    }
    const de = byCode(body, 'DE')
    expect(de.level).toBe('not_covered')
    expect(de.knownGaps).toContain('The live release has no data for this country yet.')
    expect(de.updatedAt).toBeNull()
  })

  it('gives every source shown a licence and a credit line, and the same attribution as /v1/attribution', async () => {
    const body = await report()
    for (const country of body.countries) {
      for (const source of country.sources) {
        expect(source.license).toBeTruthy()
        expect(source.credit).toBeTruthy()
      }
    }
    const v1 = await http.get('/v1/attribution', { query: { format: 'text' }, headers: auth })
    expect(v1.status).toBe(200)
    expect(body.attribution).toBe(await v1.text())
    expect(body.attribution).toContain('Base Adresse Nationale')
    expect(body.attribution).not.toContain('OpenStreetMap')
  })

  it('is cacheable by anyone: an ETag answered with 304, any origin, the release in a header', async () => {
    const first = await http.get('/api/coverage.json')
    const etag = first.headers.get('etag')!
    expect(etag).toMatch(/^"[\w-]{22}"$/)
    expect(first.headers.get('access-control-allow-origin')).toBe('*')
    expect(first.headers.get('x-mapshq-release')).toBe('cov-r1')
    expect(first.headers.get('cache-control')).toContain('public')
    const again = await http.get('/api/coverage.json', { headers: { 'If-None-Match': etag } })
    expect(again.status).toBe(304)
  })

  it('answers one country, case-insensitively, and 404 for one it has no entry for', async () => {
    const fr = await http.get('/api/coverage/fr')
    expect(fr.status).toBe(200)
    const body = await fr.json() as { release: string, country: ReportCountry, examples: unknown[] }
    expect(body.release).toBe('cov-r1')
    expect(body.country.code).toBe('FR')
    // The golden queries the live engine answers first: the sample release has rue de Miromesnil.
    expect(body.examples).toContainEqual({ q: '75008 rue de', result: 'Rue de Miromesnil, 75008 Paris' })
    for (const path of ['/api/coverage/zz', '/api/coverage/fra'])
      expect((await http.get(path)).status).toBe(404)
  })

  it('renders the page from the report: release, refresh date, levels, gaps, attribution and the report link', async () => {
    const { status, html } = await page('coverage/index.stx')
    expect(status).toBe(200)
    expect(html).toContain('<title>Coverage · MapsHQ</title>')
    expect(html).not.toContain('could not be resolved')
    expect(html).toContain('data-coverage="release">cov-r1<')
    expect(html).toContain('20 November 2026')
    expect(html).toMatch(/data-country="FR"[\s\S]*?data-level="rooftop"/)
    expect(html).toMatch(/data-country="GB"[\s\S]*?data-level="not_covered"/)
    expect(html).toContain('26,000,000')
    expect(html).toContain('The live release has no data for this country yet.')
    expect(html).toContain('Base Adresse Nationale (adresse.data.gouv.fr), Licence Ouverte 2.0')
    expect(html).toContain(`href="${config.mapshq.coverage.reportUrl}"`)
    for (const { code } of MATRIX.countries)
      expect(html).toContain(`data-country="${code}"`)
  })

  it('renders a country page with its sources, licences, gaps and refresh date, and 404 for an unknown code', async () => {
    const { status, html } = await page('coverage/[country].stx', { country: 'fr' })
    expect(status).toBe(200)
    expect(html).toContain('<title>Coverage in France · MapsHQ</title>')
    expect(html).toContain('data-source="overture-fr"')
    expect(html).toContain('etalab-2.0')
    expect(html).toContain('data-coverage="release">cov-r1<')
    expect(html).toContain('href="/dashboard/playground?q=75008%20rue%20de"')
    expect(html).toContain('gives Rue de Miromesnil, 75008 Paris')
    expect(html).toContain('Of 2,000 sampled records, search gave 96.2% as the first result and 99.1% in the top five.')

    const gb = (await page('coverage/[country].stx', { country: 'GB' })).html
    expect(gb).toContain('data-level="not_covered"')
    expect(gb).toContain('licence review')

    for (const country of ['zz', 'fra', ''])
      expect((await page('coverage/[country].stx', { country })).status).toBe(404)
  })

  it('gives each US state\'s addresses against its homes, least covered first, and nothing for a country not measured by region', async () => {
    const r = await report()
    const states = byCode(r, 'US').regionCoverage
    expect(states).toHaveLength(52)
    expect(states[0]!.addresses).toBe(0)
    expect(states.at(-2)).toEqual({ code: 'US-VT', name: 'Vermont', addresses: 34_000, homes: 340_000, ratio: 0.1 })
    expect(states.at(-1)).toMatchObject({ code: 'US-TX', ratio: 1 })
    expect(byCode(r, 'FR').regionCoverage).toEqual([])
    const us = (await page('coverage/[country].stx', { country: 'us' })).html
    expect(us).toMatch(/data-region="US-VT"[\s\S]*?34,000[\s\S]*?340,000[\s\S]*?0\.10/)
    // A release from before streets were counted says nothing of levels.
    expect(us).not.toContain('data-region-level')
    expect((await page('coverage/[country].stx', { country: 'fr' })).html).not.toContain('data-coverage="region-coverage"')
  })

  it('says at what level a US state is found, once a release has counted its streets (#270)', async () => {
    await seedBuild('cov-levels', [
      { country: 'US', level: 'rooftop', sources: ['overture-us-nad'], addressPoints: 90_000_000, streets: 9_000_000, regions: regionCoverage('US', { TX: 12_150_000, NV: 28_401 }, { TX: { streets: 500_000, withoutAddresses: 20_000 }, NV: { streets: 40_000, withoutAddresses: 38_000 } }) },
    ])
    goLive('cov-levels')
    clearCoverageReport()
    try {
      const r = await report()
      expect(byCode(r, 'US').regionCoverage.find(s => s.code === 'US-NV')).toEqual({ code: 'US-NV', name: 'Nevada', addresses: 28_401, homes: 1_330_000, ratio: 0.021, streets: 40_000, streetsWithoutAddresses: 38_000, level: 'street' })
      expect(validateSchema(schema as never, r)).toEqual([])
      const { html } = await page('coverage/[country].stx', { country: 'us' })
      expect(html).toMatch(/data-region="US-NV"[\s\S]*?data-region-level="street">\s*Street/)
      expect(html).toMatch(/data-region="US-TX"[\s\S]*?data-region-level="rooftop">\s*Address points/)
      expect(html).toContain('finds the street and not the house')
    }
    finally {
      goLive('cov-r1')
      clearCoverageReport()
    }
  })

  it('says how many houses a source has only once the live release has it: businesses in Sweden (#395)', async () => {
    await seedBuild('cov-se-before', [{ country: 'SE', level: 'place', sources: ['geonames-se'], places: 1327 }])
    await seedBuild('cov-se-after', [{ country: 'SE', level: 'place', sources: ['geonames-se', 'overture-business-se'], places: 1327, addressPoints: 213_461, streets: 76_222 }])
    const sweden = async (release: string): Promise<string[]> => {
      goLive(release)
      clearCoverageReport()
      const shown = [JSON.stringify(byCode(await report(), 'SE').knownGaps), (await page('coverage/[country].stx', { country: 'se' })).html, (await page('coverage/index.stx')).html]
      return shown.map(text => `${text.includes('No open address register')} ${text.includes('215,000 houses')}`)
    }
    try {
      expect(await sweden('cov-se-before')).toEqual(['true false', 'true false', 'true false'])
      // The overview has room for the first of them alone.
      expect(await sweden('cov-se-after')).toEqual(['true true', 'true true', 'true false'])
    }
    finally {
      goLive('cov-r1')
      clearCoverageReport()
    }
  })

  it('claims a new source only once the live release has it: Bavaria\'s streets (#25)', async () => {
    await seedBuild('cov-by-before', [{ country: 'DE', level: 'rooftop', sources: ['overture-de-be'], addressPoints: 400_000, streets: 10_000 }])
    await seedBuild('cov-by-after', [{ country: 'DE', level: 'rooftop', sources: ['overture-de-be', 'basis-dlm-de-by'], addressPoints: 400_000, streets: 226_120 }])
    const germany = async (release: string): Promise<{ bavaria: unknown, berlin: unknown, waiting: string | undefined, html: string }> => {
      goLive(release)
      clearCoverageReport()
      const r = await report()
      expect(validateSchema(schema as never, r)).toEqual([])
      const de = byCode(r, 'DE') as unknown as { knownGaps: string[], regions: Array<{ code: string, level: string, expectedLevel: string }> }
      const level = (code: string): unknown => { const found = de.regions.find(x => x.code === code)!; return [found.level, found.expectedLevel] }
      return { bavaria: level('DE-BY'), berlin: level('DE-BE'), waiting: de.knownGaps.find(g => g.startsWith('Not in the live release yet')), html: (await page('coverage/[country].stx', { country: 'de' })).html }
    }
    try {
      const before = await germany('cov-by-before')
      expect(before.bavaria).toEqual(['place', 'street'])
      expect(before.berlin).toEqual(['rooftop', 'rooftop'])
      expect(before.waiting).toContain('ATKIS Basis-DLM: streets of Bavaria')
      // A source still in licence review is not "coming": nobody has decided that.
      expect(before.waiting).not.toContain('OpenStreetMap')
      expect(before.html).toMatch(/<strong>Bavaria<\/strong>: Places only/)
      const after = await germany('cov-by-after')
      expect(after.bavaria).toEqual(['street', 'street'])
      expect(after.waiting ?? '').not.toContain('Basis-DLM')
      expect(after.html).toMatch(/<strong>Bavaria<\/strong>: Street/)
    }
    finally {
      goLive('cov-r1')
      clearCoverageReport()
    }
  })

  // #130: the same pages at /de/, with the report's numbers, dates and country names in German.
  it('renders the coverage page and a country page in German', async () => {
    installRequestContext(() => ({ locale: 'de', path: '/de/coverage' }))
    try {
      const index = (await page('coverage/index.stx')).html
      expect(index).toContain('<title>Abdeckung · MapsHQ</title>')
      expect(index).toContain('Was MapsHQ abdeckt, Land für Land')
      expect(index).toContain('20. November 2026')
      expect(index).toContain('26.000.000')
      expect(index).toContain('Frankreich')
      expect(index).toContain('data-level="rooftop">Adresspunkte<')
      for (const english of ['Data last refreshed', 'Address points', 'Known weak spots', 'Something wrong or missing?', 'none yet', 'Map of countries'])
        expect(index).not.toContain(english)

      const france = (await page('coverage/[country].stx', { country: 'fr' })).html
      expect(france).toContain('<title>Abdeckung in Frankreich · MapsHQ</title>')
      expect(france).toContain('Von 2.000 Stichproben lieferte die Suche 96,2\u00A0% als ersten Treffer und 99,1\u00A0% unter den ersten fünf.')
      expect(france).toContain('liefert Rue de Miromesnil, 75008 Paris')
      expect(france).toContain('Daten aktualisiert am <span data-coverage="refreshed">')
      for (const english of ['Coverage in', 'sampled records', 'Queries that work', 'Data refreshed', 'tell us'])
        expect(france).not.toContain(english)
    }
    finally {
      installRequestContext(() => ({ locale: 'en', path: '/coverage' }))
    }
  })

  it('lists every source in the release with its licence on the data sources page, and no blocked one', async () => {
    const { status, html } = await page('attributions.stx')
    expect(status).toBe(200)
    expect(html).toContain('data-attributions="release">cov-r1<')
    expect(html).toContain('National Address Database')
    expect(html).toContain('GeoNames (geonames.org), CC BY 4.0')
    expect(html).not.toContain('© OpenStreetMap contributors')
    expect(html).toContain('Made with Natural Earth')
  })

  it('serves the map only when the release has outlines, coloured by level', async () => {
    expect((await http.get('/api/coverage.geojson')).status).toBe(404)
    // Without outlines the page leaves the map out rather than asking for a 404.
    expect((await page('coverage/index.stx')).html).not.toContain('data-coverage="map"')

    const dir = join(scratch, 'cov-r1')
    mkdirSync(dir, { recursive: true })
    const square = (x: number, y: number) => [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]
    const outlines = countryShapes({
      type: 'FeatureCollection',
      features: [
        { properties: { ISO_A2_EH: 'FR' }, geometry: { type: 'Polygon', coordinates: square(2, 46) } },
        { properties: { ISO_A2_EH: 'GB' }, geometry: { type: 'Polygon', coordinates: square(-2, 52) } },
        { properties: { ISO_A2_EH: 'BR' }, geometry: { type: 'Polygon', coordinates: square(-50, -10) } },
      ],
    }, ['FR', 'GB', 'BR'])
    writeFileSync(join(dir, COUNTRY_SHAPES_FILE), JSON.stringify(outlines))
    writePointer('cov-r1', dir)
    clearCoverageReport()

    const res = await http.get('/api/coverage.geojson')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/geo+json')
    const map = await res.json() as { release: string, credit: string, features: Array<{ properties: { code: string, level: string } }> }
    expect(map.release).toBe('cov-r1')
    expect(map.credit).toBe('Made with Natural Earth')
    // Brazil has an outline but is not in the report, so it is not drawn.
    expect(map.features.map(f => [f.properties.code, f.properties.level])).toEqual([['FR', 'rooftop'], ['GB', 'not_covered']])
    expect((await page('coverage/index.stx')).html).toContain('data-coverage="map"')
    // The map's name is in the page's language.
    installRequestContext(() => ({ locale: 'de', path: '/de/coverage' }))
    try {
      expect((await page('coverage/index.stx')).html).toContain('aria-label="Karte der Länder, gefärbt nach Abdeckungsstufe')
    }
    finally {
      installRequestContext(() => ({ locale: 'en', path: '/coverage' }))
    }
  })

  it('shows a new release after a swap, without a deploy or a cache flush', async () => {
    expect(byCode(await report(), 'FR').addressPoints).toBe(26_000_000)
    await seedBuild('cov-r2', [{ country: 'FR', level: 'rooftop', sources: ['overture-fr'], addressPoints: 26_500_000, streets: 1_210_000 }])
    goLive('cov-r2')
    const body = await report()
    expect(body.release).toBe('cov-r2')
    expect(byCode(body, 'FR').addressPoints).toBe(26_500_000)
    // Countries the new release has no rows for are no longer counted as covered.
    expect(byCode(body, 'US').level).toBe('not_covered')
    expect((await page('coverage/index.stx')).html).toContain('data-coverage="release">cov-r2<')
  })
})
