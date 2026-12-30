import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { shardOf } from '../../app/Data/Clustering'
import { checkStructure, compareCounts, countryName, gateAccepts, goldenCountries, lostIds, renderGateMarkdown, runGate, summariseLatency } from '../../app/Data/Gate'
import { buildManifest } from '../../app/Data/Manifest'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { writeRedirects } from '../../app/Search/redirects'
import { buildAddressStore } from '../../app/Search/tier2/build'
import { fromDegrees } from '../../app/Search/tier2/codec'
import { SAMPLE_STREETS, sampleDocuments } from '../fixtures/sample'

const THRESHOLDS = { maxDrop: 0.02, warnRise: 0.25, metrics: ['addressPoints', 'streets', 'places', 'postcodes'] as const }
const counts = (addressPoints: number, streets = 100, places = 10, postcodes = 5) => ({ addressPoints, interpolated: 0, streets, places, postcodes })

describe('release gate: counts (#40)', () => {
  it('fails a country that lost more than the allowed share, naming it', () => {
    const { checks, failures, warnings } = compareCounts({ FR: counts(9_700), DE: counts(10_000) }, { FR: counts(10_000), DE: counts(10_000) }, ['FR', 'DE'], THRESHOLDS)
    expect(failures).toEqual(['France (FR) lost 3.0% of its address points (10,000 → 9,700), more than the 2.0% allowed.'])
    expect(warnings).toEqual([])
    expect(checks.find(c => c.country === 'FR' && c.metric === 'addressPoints')).toMatchObject({ verdict: 'fail', previous: 10_000, current: 9_700 })
    expect(checks.filter(c => c.verdict === 'fail')).toHaveLength(1)
  })

  it('lets a small drop through and warns about a large rise', () => {
    const { failures, warnings } = compareCounts({ FR: counts(9_900, 140) }, { FR: counts(10_000, 100) }, ['FR'], THRESHOLDS)
    expect(failures).toEqual([])
    expect(warnings).toEqual(['France (FR) gained 40.0% streets (100 → 140).'])
  })

  it('fails a country the build was asked for that has no data, and does not compare countries it did not cover', () => {
    const { failures } = compareCounts({ FR: counts(10_000) }, { FR: counts(10_000), DE: counts(10_000), NL: counts(10_000) }, ['FR', 'NL'], THRESHOLDS)
    expect(failures).toEqual(['Netherlands (NL) has no data in this release.'])
  })

  it('compares only the places of a country a trial did not build', () => {
    const { checks, failures } = compareCounts({ FR: counts(10_000), AT: counts(0, 0, 10, 0) }, { FR: counts(10_000), AT: counts(5_000) }, ['FR'], THRESHOLDS)
    expect(failures).toEqual([])
    expect(checks.filter(c => c.country === 'AT').map(c => c.metric)).toEqual(['places'])
    // One the build was asked for and came back without is a failure, by every count.
    expect(compareCounts({ AT: counts(0, 0, 10, 0) }, { AT: counts(5_000) }, ['AT'], THRESHOLDS).failures.join(' ')).toContain('Austria (AT) lost 100.0% of its address points')
  })

  it('does not count a street that merged into another as lost', () => {
    const before = { CA: counts(10_000, 1_000) }
    const after = { CA: counts(10_000, 900) }
    const merged = compareCounts(after, before, ['CA'], THRESHOLDS, { CA: { kept: 880, moved: 119, gone: 1 } })
    expect(merged.failures).toEqual([])
    expect(merged.warnings).toEqual(['Canada (CA) has 10.0% fewer streets (1,000 → 900): 119 old ones lead to another street now, 1 lead nowhere.'])
    // Streets that lead nowhere are missing, and so are address points whatever became of the streets.
    expect(compareCounts(after, before, ['CA'], THRESHOLDS, { CA: { kept: 880, moved: 20, gone: 100 } }).failures.join(' ')).toContain('lost 10.0% of its streets')
    expect(compareCounts({ CA: counts(9_000, 900) }, before, ['CA'], THRESHOLDS, { CA: { kept: 880, moved: 119, gone: 1 } }).failures).toHaveLength(1)
    expect(compareCounts(after, before, ['CA'], THRESHOLDS).failures).toHaveLength(1)
  })

  it('has nothing to compare for the first release', () => {
    const { checks, failures } = compareCounts({ FR: counts(10) }, null, ['FR'], THRESHOLDS)
    expect(failures).toEqual([])
    expect(checks.every(c => c.previous === null && c.change === null && c.verdict === 'ok')).toBe(true)
  })

  it('names countries in plain language', () => {
    expect(countryName('DE')).toBe('Germany (DE)')
    expect(countryName('XX')).toBe('XX')
  })
})

describe('release gate: street ids (#33, #289)', () => {
  it('names each country where too many ids of the last release lead nowhere', () => {
    expect(lostIds({ US: { kept: 850, moved: 50, gone: 100 }, FR: { kept: 995, moved: 0, gone: 5 }, DE: { kept: 0, moved: 1000, gone: 0 } }, 0.01))
      .toEqual(['United States (US): 10.0% of the last release\'s street ids lead nowhere now (100), more than 1.0%. Whoever saved one gets "gone".'])
  })
})

// A real release of the sample streets: Tier 1 documents and Tier 2 stores.
const root = mkdtempSync(join(tmpdir(), 'mapshq-gate-'))
const dir = join(root, 'release')
const golden = join(root, 'golden')
afterAll(() => rmSync(root, { recursive: true, force: true }))

beforeAll(async () => {
  mkdirSync(dir, { recursive: true })
  mkdirSync(golden, { recursive: true })
  const lines = sampleDocuments().map(d => JSON.stringify({
    id: d.id, name: d.name, name_alt: d.name_alt ?? [], locality: d.locality, region: d.region ?? [], postcodes: d.postcodes ?? [],
    country: d.country, location: [d.location.lat, d.location.lng], bbox: d.bbox ?? [d.location.lng, d.location.lat, d.location.lng, d.location.lat],
    importance: d.importance, n_addr: d.addresses ?? 1, d_street: d.display?.street ?? d.name, d_locality: d.display?.locality ?? '',
    d_region: d.display?.region ?? '', d_postcode: d.display?.postcode ?? '', source: 'sample',
  }))
  writeFileSync(join(dir, `streets-${shardOf('DE')}.jsonl`), `${lines.join('\n')}\n`)
  const streets = SAMPLE_STREETS.filter(s => s.country === 'DE').map(s => ({
    id: BigInt(s.id),
    addresses: s.numbers.map(([houseNumber, placement, north]) => ({ houseNumber, placement, latE6: fromDegrees(s.lat + north / 111_320), lngE6: fromDegrees(s.lng), postcode: s.postcode, source: 'sample' })),
  }))
  await buildAddressStore(streets, { outDir: dir, shard: 'de', verify: true })
  writeFileSync(join(golden, 'de.jsonl'), `${JSON.stringify({ q: 'hauptstraße 12 berlin', class: 'clean', country: 'DE', expectText: 'Hauptstraße 12' })}\n`)
})

async function manifestOf(countries = { DE: counts(2, 1, 0, 0) }) {
  return buildManifest(dir, { release: 'gate-test', countries, sources: [], commit: null })
}

describe('release gate: structure (#40)', () => {
  it('passes a complete release and names a country with no Tier 2 store or streets shard', async () => {
    const manifest = await manifestOf()
    expect(await checkStructure(dir, manifest, ['DE'])).toEqual([])
    const problems = await checkStructure(dir, manifest, ['DE', 'FR'])
    expect(problems).toEqual([
      expect.stringContaining('France (FR) has no streets shard'),
      expect.stringContaining('France (FR) has no Tier 2 store (addr-fr.sqlite)'),
    ])
  })
})

describe('release gate: reverse geocoding (#240)', () => {
  it('refuses a store whose addresses are not found at their own coordinates', async () => {
    const file = join(dir, 'addr-de.sqlite')
    const intact = readFileSync(file)
    const db = new Database(file)
    db.run('DELETE FROM cell')
    db.close()
    try {
      expect(await checkStructure(dir, await manifestOf(), ['DE'])).toEqual([
        expect.stringMatching(/^Germany \(DE\): (\d+) of \1 sampled addresses are not found at their own coordinates/),
      ])
    }
    finally {
      writeFileSync(file, intact)
    }
  })
})

describe('release gate: an unreadable store', () => {
  it('is refused by name', async () => {
    const file = join(dir, 'addr-de.sqlite')
    const intact = readFileSync(file)
    writeFileSync(file, 'not a database')
    try {
      expect(await checkStructure(dir, await manifestOf(), ['DE'])).toEqual([expect.stringContaining('Germany (DE): addr-de.sqlite cannot be read')])
    }
    finally {
      writeFileSync(file, intact)
    }
  })
})

describe('release gate: golden queries and the verdict (#40)', () => {
  it('asks golden queries only of countries the build was asked for or holds streets for', () => {
    // A Luxembourg build lists Germany for its places alone: Germany's address
    // queries are not this release's to answer.
    const counts = {
      LU: { addressPoints: 179_122, interpolated: 0, streets: 8_731, places: 120, postcodes: 4_199 },
      DE: { addressPoints: 0, interpolated: 0, streets: 0, places: 5_000, postcodes: 0 },
      FR: { addressPoints: 0, interpolated: 0, streets: 40, places: 900, postcodes: 0 },
    }
    expect(goldenCountries(counts, ['LU'])).toEqual(['FR', 'LU'])
    // A country the build was asked for is judged even when it came out empty.
    expect(goldenCountries(counts, ['lu', 'GB'])).toEqual(['FR', 'GB', 'LU'])
  })

  it('passes a release whose golden queries find their addresses through the real pipeline', async () => {
    const report = await runGate({
      dir,
      manifest: await manifestOf(),
      previous: { release: 'before', countries: { DE: counts(2, 1, 0, 0) } },
      expected: ['DE'],
      counts: THRESHOLDS,
      golden: { index: new MemoryStreetIndex(), thresholds: { clean: 0.95, typo: 0 }, goldenDir: golden },
    })
    expect(report.failures).toEqual([])
    expect(report.passed).toBe(true)
    expect(gateAccepts(report)).toBe(true)
    expect(report.golden!.reports[0]!.byClass.clean).toMatchObject({ rows: 1, recallAt1: 1 })
  })

  it('takes the street an old id leads to for the one a query was drawn with', async () => {
    const own = join(root, 'moved')
    mkdirSync(own, { recursive: true })
    const asked = async (expectId: string) => {
      writeFileSync(join(own, 'de.jsonl'), `${JSON.stringify({ q: 'hauptstraße 12 berlin', class: 'clean', country: 'DE', expectId })}\n`)
      const report = await runGate({ dir, manifest: await manifestOf(), previous: null, expected: ['DE'], counts: THRESHOLDS, golden: { index: new MemoryStreetIndex(), thresholds: { clean: 0.95, typo: 0 }, goldenDir: own } })
      return report.golden!.reports[0]!
    }
    const before = await asked('mhq:address:999:12')
    expect(before.byClass.clean).toMatchObject({ recallAt1: 0 })
    const street = before.failures[0]!.got![0]!.id!.split(':')[2]!
    const file = writeRedirects(dir, new Map([['999', { successor: street, since: '2026-12-28' }]]), { release: 'now', previous: 'before' })
    try {
      expect((await asked('mhq:address:999:12')).byClass.clean).toMatchObject({ recallAt1: 1 })
      expect((await asked('mhq:address:998:12')).byClass.clean).toMatchObject({ recallAt1: 0 })
    }
    finally {
      rmSync(file, { force: true })
      rmSync(own, { recursive: true, force: true })
    }
  })

  it('blocks a release whose golden queries miss, and says which', async () => {
    writeFileSync(join(golden, 'de.jsonl'), `${JSON.stringify({ q: 'hauptstraße 12 berlin', class: 'clean', country: 'DE', expectText: 'Hauptstraße 12' })}\n${JSON.stringify({ q: 'unter den linden 1 berlin', class: 'clean', country: 'DE', expectText: 'Unter den Linden 1' })}\n`)
    const report = await runGate({
      dir,
      manifest: await manifestOf(),
      previous: null,
      expected: ['DE'],
      counts: THRESHOLDS,
      golden: { index: new MemoryStreetIndex(), thresholds: { clean: 0.95, typo: 0 }, goldenDir: golden },
    })
    expect(report.passed).toBe(false)
    expect(report.failures.join(' ')).toMatch(/DE/)
    expect(renderGateMarkdown(report)).toContain('"unter den linden 1 berlin" not found')
    // How long the countries took stands in it where they were built (#369).
    expect(renderGateMarkdown(report)).not.toContain('## Time to build')
    expect(renderGateMarkdown({ ...report, times: [{ country: 'DE', seconds: 1573, steps: { staging: 171.4, clustering: 1401.2 } }] }))
      .toContain('| Germany (DE) | 1,573 | clustering 1,401, staging 171 |')
  })

  it('accepts a failing release only with a reason, and records it', async () => {
    const input = {
      dir,
      manifest: await manifestOf({ DE: counts(1, 1, 0, 0) }),
      previous: { release: 'before', countries: { DE: counts(2, 1, 0, 0) } },
      expected: ['DE'],
      counts: THRESHOLDS,
      golden: null,
    }
    const blocked = await runGate(input)
    expect(blocked.failures).toEqual(['Germany (DE) lost 50.0% of its address points (2 → 1), more than the 2.0% allowed.'])
    expect(gateAccepts(blocked)).toBe(false)
    expect(gateAccepts(await runGate({ ...input, override: '   ' }))).toBe(false)
    const accepted = await runGate({ ...input, override: 'Berlin re-surveyed; duplicates removed' })
    expect(accepted.passed).toBe(false)
    expect(accepted.override).toEqual({ reason: 'Berlin re-surveyed; duplicates removed' })
    expect(gateAccepts(accepted)).toBe(true)
    expect(renderGateMarkdown(accepted)).toContain('**Override:** Berlin re-surveyed; duplicates removed')
  })

  it('reads what became of the streets only against the release it compares with', async () => {
    const file = writeRedirects(dir, new Map([['1', { successor: '2', since: '2026-12-25' }]]), { release: 'now', previous: 'before', countries: { DE: { kept: 1, moved: 1, gone: 0 } } })
    try {
      const input = { dir, manifest: await manifestOf(), expected: ['DE'], counts: THRESHOLDS, golden: null }
      const streets = { DE: counts(2, 2, 0, 0) }
      const report = await runGate({ ...input, previous: { release: 'before', countries: streets } })
      expect(report.failures).toEqual([])
      expect(report.warnings).toContain('Germany (DE) has 50.0% fewer streets (2 → 1): 1 old ones lead to another street now, 0 lead nowhere.')
      expect((await runGate({ ...input, previous: { release: 'earlier', countries: streets } })).failures.join(' ')).toContain('lost 50.0% of its streets')
    }
    finally {
      rmSync(file, { force: true })
    }
  })

  it('fails a release with a truncated shard and does not run the queries on it', async () => {
    const manifest = await manifestOf()
    const shard = join(dir, `streets-${shardOf('DE')}.jsonl`)
    const original = await Bun.file(shard).text()
    truncateSync(shard, 10)
    try {
      const report = await runGate({ dir, manifest, previous: null, expected: ['DE'], counts: THRESHOLDS, golden: { index: new MemoryStreetIndex(), thresholds: { clean: 0.95, typo: 0 }, goldenDir: golden } })
      expect(report.passed).toBe(false)
      expect(report.structure).toEqual([expect.stringContaining(`streets-${shardOf('DE')}.jsonl is 10 bytes`)])
      expect(report.golden).toBeNull()
      expect(report.warnings).toContain('The golden queries did not run: the release is not structurally sound.')
    }
    finally {
      writeFileSync(shard, original)
    }
  })
})

describe('gate search latency (#38)', () => {
  it('summarises the gate\'s search timings with the slowest queries', () => {
    const timings = Array.from({ length: 100 }, (_, i) => ({ q: `q${i}`, ms: i + 1 }))
    const latency = summariseLatency('typesense', timings)!
    expect(latency).toMatchObject({ engine: 'typesense', queries: 100, p50Ms: 51, p95Ms: 96, maxMs: 100 })
    expect(latency.slowest.map(s => s.q)).toEqual(['q99', 'q98', 'q97', 'q96', 'q95'])
    expect(summariseLatency('typesense', [])).toBeUndefined()
  })
})
