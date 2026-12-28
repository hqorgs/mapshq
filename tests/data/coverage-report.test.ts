import type { CountryRoundTrip, RoundTripSample, RoundTripSearch, RoundTripThresholds } from '../../app/Coverage/roundTrip'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refreshDatabase } from '@stacksjs/testing/database'
import { COVERAGE_QA_FILE, coverageHistory, coverageQaProblems, recordRoundTrips, runCoverageQa, writeCoverageQa } from '../../app/Coverage/qa'
import { abbreviateStreet, roundTripCountry, roundTripProblem, sampleRoundTrips } from '../../app/Coverage/roundTrip'
import { shardOf } from '../../app/Data/Clustering'
import { renderGateMarkdown, runGate, withReleaseSearch } from '../../app/Data/Gate'
import { buildManifest, withFiles } from '../../app/Data/Manifest'
import CountryCoverage from '../../app/Models/CountryCoverage'
import IndexBuild from '../../app/Models/IndexBuild'
import { canonicalStreet, canonicalText } from '../../app/Search/CountryProfile'
import { encodeFeatureId } from '../../app/Search/FeatureId'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { profileFor } from '../../app/Search/profiles'
import { buildAddressStore } from '../../app/Search/tier2/build'
import { fromDegrees } from '../../app/Search/tier2/codec'

const THRESHOLDS: RoundTripThresholds = {
  rooftop: { top1: 0.9, top5: 0.97 },
  interpolated: { top1: 0.85, top5: 0.95 },
  street: { top1: 0.85, top5: 0.95 },
  postcode: { top1: 0.9, top5: 0.98 },
  place: { top1: 0.8, top5: 0.95 },
}
const HALF: RoundTripThresholds = Object.fromEntries(Object.keys(THRESHOLDS).map(k => [k, { top1: 0.5, top5: 0.5 }])) as RoundTripThresholds
const counts = (addressPoints: number, streets: number, interpolated = 0) => ({ addressPoints, interpolated, streets, places: 0, postcodes: 0 })

describe('coverage round trip: how records are typed (#43)', () => {
  it('shortens the street type the way the country writes it', () => {
    expect(abbreviateStreet('Hauptstraße', profileFor('DE')!)).toBe('hauptstr')
    expect(abbreviateStreet('Avenue de l\'Opéra', profileFor('FR')!)).toBe('ave de l\'Opéra')
    expect(abbreviateStreet('Kastanienallee', profileFor('DE')!)).toBeNull()
  })

  it('types only short forms the country writes, glued only where the query side splits them off (#224)', () => {
    const cases: Array<[string, string, string | null]> = [
      ['NL', 'Meidoornplein', 'meidoornpln'],
      ['BE', 'Brusselsesteenweg', 'brusselsestwg'],
      ['DK', 'Rådhuspladsen', 'radhuspl'],
      ['NO', 'Storgata', 'storgt'],
      ['NO', 'Drammensveien', 'drammensvei'],
      // No short form of their own: not typed as another language's (`laugavej`, `mannerheimintvej`).
      ['IS', 'Laugavegur', null],
      ['FI', 'Mannerheimintie', null],
      ['SE', 'Drottninggatan', null],
    ]
    for (const [country, street, short] of cases) {
      const profile = profileFor(country)!
      expect(abbreviateStreet(street, profile), street).toBe(short)
      if (short) expect(canonicalText(short, profile), short).toBe(canonicalText(street, profile))
    }
    // As typed in the wild: Dutch `pl`, Norwegian `gt`.
    expect(canonicalText('meidoornpl 16', profileFor('NL')!)).toBe('meidoorn pl 16')
    expect(canonicalText('storgt 5', profileFor('NO')!)).toBe(canonicalText('storgata 5', profileFor('NO')!))
  })
})

// A release of two Berlin streets, the second indexed under a name nobody
// types, so its addresses cannot be found: half the sample misses.
const root = mkdtempSync(join(tmpdir(), 'mapshq-coverage-'))
const dir = join(root, 'release')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const STREETS = [
  { id: '2001', name: null, street: 'Hauptstraße', postcode: '10827', lat: 52.4870, lng: 13.3540, numbers: ['12', '14'] },
  { id: '2002', name: 'zzzz', street: 'Kastanienallee', postcode: '10435', lat: 52.5380, lng: 13.4100, numbers: ['3', '5'] },
]

beforeAll(async () => {
  await refreshDatabase()
  mkdirSync(dir, { recursive: true })
  const lines = STREETS.map(s => ({ ...s, ...(s.name ? { name: s.name, alt: [] } : canonicalStreet(s.street, profileFor('DE')!)) })).map(s => JSON.stringify({
    id: s.id, name: s.name, name_alt: s.alt, locality: ['berlin'], region: [], postcodes: [s.postcode], country: 'DE',
    location: [s.lat, s.lng], bbox: [s.lng, s.lat, s.lng, s.lat], importance: 1000, n_addr: s.numbers.length,
    d_street: s.street, d_locality: 'Berlin', d_region: '', d_postcode: s.postcode, source: 'sample',
  }))
  writeFileSync(join(dir, `streets-${shardOf('DE')}.jsonl`), `${lines.join('\n')}\n`)
  await buildAddressStore(STREETS.map(s => ({
    id: BigInt(s.id),
    addresses: s.numbers.map((houseNumber, i) => ({ houseNumber, placement: 'rooftop' as const, latE6: fromDegrees(s.lat + i * 0.0002), lngE6: fromDegrees(s.lng), postcode: s.postcode, source: 'sample' })),
  })), { outDir: dir, shard: 'de', verify: true })
})

describe('coverage round trip: sampling (#43)', () => {
  it('samples one address per street, the same way every time, with the variants people type', async () => {
    const first = await sampleRoundTrips(dir, { levels: { DE: 'rooftop' }, count: 10, seed: 7 })
    const again = await sampleRoundTrips(dir, { levels: { DE: 'rooftop' }, count: 10, seed: 7 })
    expect(again).toEqual(first)
    const samples = first.get('DE')!
    expect(samples).toHaveLength(2)
    const haupt = samples.find(s => s.queries.full?.includes('Hauptstraße'))!
    const number = haupt.expectId === encodeFeatureId({ kind: 'address', id: '2001', number: '12' }) ? '12' : '14'
    expect(haupt.expectId).toBe(encodeFeatureId({ kind: 'address', id: '2001', number }))
    expect(haupt.queries.full).toContain('10827')
    expect(haupt.queries.full).toContain('Berlin')
    expect(haupt.queries.no_postcode).not.toContain('10827')
    expect(haupt.queries.no_locality).not.toContain('Berlin')
    expect(haupt.queries.abbreviated).toContain('hauptstr')
  })

  it('samples streets, without house numbers, for a street-level country, and caps the count', async () => {
    const samples = (await sampleRoundTrips(dir, { levels: { DE: 'street' }, count: 1 })).get('DE')!
    expect(samples).toHaveLength(1)
    expect(samples[0]!.kind).toBe('street')
    expect(['2001', '2002'].map(id => encodeFeatureId({ kind: 'street', id }))).toContain(samples[0]!.expectId)
    expect(samples[0]!.queries.full).not.toMatch(/\d+ (Hauptstraße|Kastanienallee)|(Hauptstraße|Kastanienallee) \d+,/)
  })

  it('needs no country profile for a country known only by its places or postcodes', async () => {
    // A release's places cover countries well beyond its address coverage; their
    // samples are queried by name, so a missing profile must not fail the gate.
    expect(profileFor('ZZ')).toBeUndefined()
    const samples = await sampleRoundTrips(dir, { levels: { ZZ: 'place', DE: 'street' }, count: 1 })
    expect(samples.get('ZZ')).toEqual([])
    expect(samples.get('DE')).toHaveLength(1)
    await expect(sampleRoundTrips(dir, { levels: { ZZ: 'street' }, count: 1 })).rejects.toThrow('ZZ has no country profile')
  })
})

describe('coverage round trip: scores (#43)', () => {
  const samples: RoundTripSample[] = ['a', 'b', 'c', 'd'].map(id => ({ country: 'DE', kind: 'address', expectId: id, queries: { full: `q ${id}`, no_postcode: `p ${id}` } }))

  it('counts first and top-five hits per variant and judges the full form by the level\'s thresholds', async () => {
    // `a` and `b` first, `c` third, `d` never; the shorter form finds only `a`.
    const search: RoundTripSearch = async (q) => {
      const id = q.slice(2)
      if (q.startsWith('p ')) return id === 'a' ? [{ id, confidence: 'rooftop' }] : []
      if (id === 'c') return [{ id: 'x' }, { id: 'y' }, { id: 'c', confidence: 'rooftop' }]
      if (id === 'd') return [{ id: 'x' }]
      return [{ id, confidence: 'rooftop' }]
    }
    const r = await roundTripCountry('DE', 'rooftop', samples, search, THRESHOLDS)
    expect(r.sampled).toBe(4)
    expect(r.variants.full).toMatchObject({ top1: 0.5, top5: 0.75 })
    expect(r.variants.no_postcode).toMatchObject({ top1: 0.25, top5: 0.25 })
    expect(r.passed).toBe(false)
    expect(r.misses.length).toBeGreaterThan(0)
    expect(roundTripProblem(r, 'Germany')).toBe('Germany (DE) found 50.0% of 4 sampled addresses first and 75.0% in the top five, below the rooftop thresholds of 90.0% and 97.0%.')
    expect((await roundTripCountry('DE', 'rooftop', samples, search, HALF)).passed).toBe(true)
  })

  it('flags a level the confidences do not bear out', async () => {
    const along: RoundTripSearch = async q => [{ id: q.slice(2), confidence: 'interpolated' }]
    const asRooftop = await roundTripCountry('DE', 'rooftop', samples, along, THRESHOLDS)
    expect(asRooftop.passed).toBe(true)
    expect(asRooftop.levelVerified).toBe(false)
    expect(roundTripProblem(asRooftop, 'Germany')).toBe('Germany (DE) is stated as rooftop, but only 0.0% of the addresses it found resolved on the building.')
    const asInterpolated = await roundTripCountry('DE', 'interpolated', samples, along, THRESHOLDS)
    expect(asInterpolated.levelVerified).toBe(true)
    expect(roundTripProblem(asInterpolated, 'Germany')).toBeNull()

    const street: RoundTripSearch = async q => [{ id: q.slice(2), confidence: 'street' }]
    const asInterpolatedStreet = await roundTripCountry('DE', 'interpolated', samples, street, THRESHOLDS)
    expect(roundTripProblem(asInterpolatedStreet, 'Germany')).toBe('Germany (DE) is stated as interpolated, but only 0.0% of the addresses it found resolved on the building or along the street.')
  })

  it('gives the same report when several queries are asked at once, whichever answers first (#369)', async () => {
    let running = 0
    let most = 0
    const search: RoundTripSearch = async (q) => {
      most = Math.max(most, ++running)
      await Bun.sleep(q.endsWith('a') ? 15 : 1)
      running--
      return q.endsWith('c') ? [] : [{ id: q.slice(2), confidence: 'rooftop' }]
    }
    const one = await roundTripCountry('DE', 'rooftop', samples, search, THRESHOLDS)
    expect(most).toBe(1)
    expect(await roundTripCountry('DE', 'rooftop', samples, search, THRESHOLDS, 3)).toEqual(one)
    expect(most).toBe(3)
  })

  it('says when a country has nothing to sample', async () => {
    const r = await roundTripCountry('DE', 'rooftop', [], async () => [], THRESHOLDS)
    expect(r.passed).toBe(false)
    expect(roundTripProblem(r, 'Germany')).toBe('Germany (DE) has no address points to sample, so its rooftop level is not checked.')
  })
})

async function manifestOf(release: string) {
  return buildManifest(dir, { release, countries: { DE: counts(4, 2) }, sources: [], commit: null })
}

describe('coverage round trip: the report through the real pipeline (#43)', () => {
  it('finds the searchable street, misses the other, and writes a report that matches its schema', async () => {
    const report = await withReleaseSearch(new MemoryStreetIndex(), 'coverage-test', dir, search => runCoverageQa({
      dir,
      release: 'coverage-test',
      countries: { DE: counts(4, 2) },
      search: (q, country) => search(q, { countries: [country] }),
      settings: { sample: 10, seed: 1, thresholds: THRESHOLDS },
      now: new Date('2026-12-01T00:00:00Z'),
    }))
    const de = report.countries[0]!
    expect(de).toMatchObject({ code: 'DE', name: 'Germany', level: 'rooftop', counts: { addressPoints: 4, streets: 2 } })
    expect(de.roundTrip.sampled).toBe(2)
    expect(de.roundTrip.variants.full).toMatchObject({ top1: 0.5, top5: 0.5 })
    expect(de.roundTrip.confidence).toEqual({ rooftop: 1 })
    // Below its thresholds, so the level is not verified either.
    expect(de.roundTrip.levelVerified).toBe(false)
    expect(de.roundTrip.misses).toHaveLength(1)
    expect(['3', '5'].map(number => encodeFeatureId({ kind: 'address', id: '2002', number }))).toContain(de.roundTrip.misses[0]!.expectId)
    expect(de.roundTrip.misses.map(m => m.q).join(' ')).toContain('Kastanienallee')
    expect(report.flagged).toEqual([expect.stringContaining('Germany (DE) found 50.0% of 2 sampled addresses first')])
    expect(coverageQaProblems(report)).toEqual([])
    expect(coverageQaProblems({ ...report, version: 'one' })).not.toEqual([])
    expect(() => writeCoverageQa(dir, { ...report, countries: [{ ...de, roundTrip: { ...de.roundTrip, sampled: -1 } as CountryRoundTrip }] })).toThrow('does not match its schema')
  })

  it('warns from the release gate, or fails it with failGate, and keeps the round trip in the report', async () => {
    const base = { dir, previous: null, expected: ['DE'], counts: { maxDrop: 0.02, warnRise: 0.25, metrics: ['addressPoints', 'streets', 'places', 'postcodes'] as const }, golden: null }
    const warned = await runGate({ ...base, manifest: await manifestOf('gate-cov'), coverage: { index: new MemoryStreetIndex(), settings: { sample: 10, seed: 1, thresholds: THRESHOLDS, failGate: false } } })
    expect(warned.passed).toBe(true)
    expect(warned.warnings).toEqual([expect.stringContaining('Germany (DE) found 50.0%')])
    expect(warned.coverage!.countries[0]!.roundTrip.sampled).toBe(2)
    expect(renderGateMarkdown(warned)).toContain('## Coverage round trip')

    const failed = await runGate({ ...base, manifest: await manifestOf('gate-cov'), coverage: { index: new MemoryStreetIndex(), settings: { sample: 10, seed: 1, thresholds: THRESHOLDS, failGate: true } } })
    expect(failed.passed).toBe(false)
    expect(failed.failures).toEqual([expect.stringContaining('Germany (DE) found 50.0%')])

    const passed = await runGate({ ...base, manifest: await manifestOf('gate-cov'), coverage: { index: new MemoryStreetIndex(), settings: { sample: 10, seed: 1, thresholds: HALF, failGate: true } } })
    expect(passed.passed).toBe(true)
    expect(passed.warnings).toEqual([])
  })

  it('lists coverage.json in the manifest', async () => {
    const report = await withReleaseSearch(new MemoryStreetIndex(), 'coverage-manifest', dir, search => runCoverageQa({
      dir,
      release: 'coverage-manifest',
      countries: { DE: counts(4, 2) },
      search: (q, country) => search(q, { countries: [country] }),
      settings: { sample: 10, seed: 1, thresholds: HALF },
    }))
    const file = writeCoverageQa(dir, report)
    expect(file).toBe(COVERAGE_QA_FILE)
    const manifest = await withFiles(dir, await manifestOf('coverage-manifest'), [file])
    expect(manifest.files.find(f => f.path === COVERAGE_QA_FILE)).toMatchObject({ kind: 'coverage' })
    expect(JSON.parse(readFileSync(join(dir, COVERAGE_QA_FILE), 'utf8')).release).toBe('coverage-manifest')
    rmSync(join(dir, COVERAGE_QA_FILE))
  })
})

describe('coverage round trip: records and trend (#43)', () => {
  const roundTrip = (top1: number): CountryRoundTrip => ({
    country: 'DE', level: 'rooftop', kind: 'address', sampled: 100, variants: { full: { queries: 100, top1, top5: top1 } },
    confidence: { rooftop: 100 }, threshold: THRESHOLDS.rooftop, passed: top1 >= 0.9, levelVerified: true, misses: [],
  })
  const report = (release: string, top1: number) => ({
    $schema: '/api/coverage-qa.schema.json', version: 1, release, at: new Date().toISOString(), sample: { count: 100, seed: 1 }, flagged: [],
    countries: [{ code: 'DE', name: 'Germany', level: 'rooftop' as const, counts: { addressPoints: 100, streets: 10, places: 0, postcodes: 0 }, roundTrip: roundTrip(top1), trend: [] }],
  })

  it('keeps each build\'s round trip on its coverage row and gives the earlier ones newest first', async () => {
    const builds = []
    for (const [i, release] of ['2026-09-01.0', '2026-10-01.0', '2026-11-01.0', '2026-12-01.0'].entries()) {
      const build = await IndexBuild.create({ release, status: 'published' })
      await CountryCoverage.create({ indexBuildId: build.id, country: 'DE', level: 'rooftop', addressPoints: 100 + i, interpolated: 0, streets: 10, places: 0, postcodes: 0, sources: '[]' })
      builds.push(build)
    }
    // The second build never ran the round trip.
    await recordRoundTrips(builds[0]!.id as number, report('2026-09-01.0', 0.95))
    await recordRoundTrips(builds[2]!.id as number, report('2026-11-01.0', 0.91))
    const stored = CountryCoverage.where('index_build_id', builds[2]!.id as number).where('country', 'DE').first()
    expect(JSON.parse(String(stored!.roundTrip)).variants.full.top1).toBe(0.91)

    const history = await coverageHistory(builds[3]!.id as number, ['DE', 'FR'])
    expect(history).toEqual({ DE: [
      { release: '2026-11-01.0', top1: 0.91, top5: 0.91, addressPoints: 102 },
      { release: '2026-09-01.0', top1: 0.95, top5: 0.95, addressPoints: 100 },
    ] })
    expect(await coverageHistory(builds[3]!.id as number, ['DE'], 1)).toEqual({ DE: [{ release: '2026-11-01.0', top1: 0.91, top5: 0.91, addressPoints: 102 }] })
    expect(await coverageHistory(builds[0]!.id as number, ['DE'])).toEqual({})
  })
})
