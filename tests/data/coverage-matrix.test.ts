import type { CoverageMatrix, CoverageSource } from '../../database/data/coverage-matrix.schema'
import { describe, expect, it } from 'bun:test'
import { TIERS, validateCoverageMatrix } from '../../database/data/coverage-matrix.schema'
import matrixJson from '../../database/data/coverage-matrix.json'
import { BOUNDARY_DATASET } from '../../app/Data/Boundaries'
import { TIMEZONE_DATASET } from '../../app/Data/Timezones'
import { TILEQUERY_DATASET } from '../../app/Tiles/tilequery'
import { IP_DATASETS } from '../../app/Data/Ip/datasets'

const matrix = matrixJson as CoverageMatrix
const root = new URL('../../', import.meta.url)
const bySlug = new Map(matrix.sources.map(s => [s.slug, s]))

// Statuses as the licence review states them (docs/legal/data-licences.md, decision table).
const STATUS_WORDS: [RegExp, CoverageSource['status']][] = [
  [/^Approved with conditions/, 'conditional'],
  [/^Approved/, 'approved'],
  [/^Blocked/, 'blocked'],
  [/^Needs counsel/, 'pending'],
]

async function licenceRowStatuses(): Promise<Map<string, CoverageSource['status']>> {
  const text = await Bun.file(new URL('docs/legal/data-licences.md', root)).text()
  const rows = new Map<string, CoverageSource['status']>()
  for (const line of text.split('\n')) {
    const match = /^\| (S\d{2}) \|/.exec(line)
    if (!match)
      continue
    const cells = line.split(' | ')
    const statusCell = cells[cells.length - 1].replace(/\s*\|\s*$/, '').trim()
    const status = STATUS_WORDS.find(([pattern]) => pattern.test(statusCell))?.[1]
    if (!status)
      throw new Error(`unrecognised status for ${match[1]}: ${statusCell}`)
    rows.set(match[1], status)
  }
  return rows
}

// Countries Overture lists in its addresses attribution for the pinned release, limited to North
// America and Europe (https://docs.overturemaps.org/attribution/, read 2026-12-01).
const OVERTURE_NA_EUROPE = ['US', 'CA', 'MX', 'AT', 'BE', 'HR', 'CZ', 'DK', 'EE', 'FO', 'FI', 'FR', 'DE', 'GL', 'IS', 'IT', 'LV', 'LI', 'LT', 'LU', 'NL', 'NO', 'PL', 'PT', 'RS', 'SK', 'SI', 'ES', 'CH']
const EU_EEA = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO']
const GAP = ['GB', 'IE', 'SE', 'HU', 'RO', 'GR', 'BG', 'CY', 'MT']
const ASIA_PACIFIC = ['PH']

describe('coverage matrix', () => {
  it('validates against the schema checked in beside it', () => {
    expect(validateCoverageMatrix(matrix)).toEqual([])
  })

  it('rejects a document that breaks the schema', () => {
    const broken = structuredClone(matrix) as unknown as { countries: Record<string, unknown>[], sources: Record<string, unknown>[] }
    broken.countries[0].expectedLevel = 'interpolated'
    broken.sources[0].status = 'counsel'
    broken.sources[1].colour = 'red'
    const problems = validateCoverageMatrix(broken)
    expect(problems.some(p => p.includes('expectedLevel'))).toBe(true)
    expect(problems.some(p => p.includes('status'))).toBe(true)
    expect(problems.some(p => p.includes('colour: unknown field'))).toBe(true)
  })

  it('has one row per launch country', () => {
    const codes = matrix.countries.map(c => c.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect([...codes].sort()).toEqual([...new Set([...OVERTURE_NA_EUROPE, ...GAP, ...ASIA_PACIFIC, 'GB'])].sort())
    for (const code of EU_EEA) expect(codes).toContain(code)
  })

  it('marks Overture coverage as the attribution page lists it', () => {
    for (const country of matrix.countries)
      expect([country.code, country.inOverture]).toEqual([country.code, OVERTURE_NA_EUROPE.includes(country.code)])
    for (const code of ['BG', 'CY', 'MT']) {
      const country = matrix.countries.find(c => c.code === code)!
      expect(country.group).toBe('europe-gap')
      // They have the houses of businesses (#323), and no register but Sofia's (#385).
      expect(country.address.sources).toEqual([...code === 'BG' ? ['bg-sofia'] : [], `overture-business-${code.toLowerCase()}`])
    }
  })

  it('names a source or an explicit "not available" for every tier', () => {
    for (const country of matrix.countries) {
      for (const tier of TIERS) {
        const entry = country[tier]
        if (entry.sources.length === 0)
          expect([country.code, tier, (entry.notAvailable?.length ?? 0) > 0]).toEqual([country.code, tier, true])
        else
          expect([country.code, tier, entry.notAvailable]).toEqual([country.code, tier, undefined])
      }
    }
  })

  it('references only known sources, and never a blocked one in a tier', () => {
    for (const country of matrix.countries) {
      const used = [...TIERS.flatMap(t => country[t].sources), ...(country.regions ?? []).flatMap(r => [...r.address.sources, ...r.street?.sources ?? []])]
      for (const slug of used) {
        const source = bySlug.get(slug)
        expect([country.code, slug, source?.status === 'blocked']).toEqual([country.code, slug, false])
        expect(source?.country).toBe(country.code)
      }
      for (const slug of country.blockedSources)
        expect([slug, bySlug.get(slug)?.status]).toEqual([slug, 'blocked'])
    }
  })

  it('copies every source status from its row in the licence review', async () => {
    const statuses = await licenceRowStatuses()
    expect(statuses.size).toBe(91)
    for (const source of matrix.sources)
      expect([source.slug, source.licenceRow, source.status]).toEqual([source.slug, source.licenceRow, statuses.get(source.licenceRow)!])
  })

  it('counts every row in the licence review\'s summary table', async () => {
    const statuses = [...(await licenceRowStatuses()).values()]
    const text = await Bun.file(new URL('docs/legal/data-licences.md', root)).text()
    const summary = (label: string): number => Number(new RegExp(`^\\| ${label} \\| (\\d+) \\|`, 'm').exec(text)?.[1])
    expect(summary('Approved')).toBe(statuses.filter(s => s === 'approved').length)
    expect(summary('Approved with conditions')).toBe(statuses.filter(s => s === 'conditional').length)
    expect(summary('Blocked')).toBe(statuses.filter(s => s === 'blocked').length)
    expect(summary('Needs counsel')).toBe(statuses.filter(s => s === 'pending').length)
  })

  it('keeps the timezone, boundary, tile and IP datasets on licence rows of their own, outside the matrix', async () => {
    const statuses = await licenceRowStatuses()
    for (const dataset of [TIMEZONE_DATASET, BOUNDARY_DATASET, TILEQUERY_DATASET, ...Object.values(IP_DATASETS)]) {
      expect([dataset.slug, statuses.get(dataset.licenceRow)]).toEqual([dataset.slug, 'conditional'])
      expect(matrix.sources.some(s => s.licenceRow === dataset.licenceRow)).toBe(false)
    }
  })

  it('derives each country\'s licence columns from its sources', () => {
    for (const country of matrix.countries) {
      const used = new Set([...TIERS.flatMap(t => country[t].sources), ...(country.regions ?? []).flatMap(r => [...r.address.sources, ...r.street?.sources ?? []])])
      const sources = [...used].map(s => bySlug.get(s)!)
      expect([country.code, country.licences]).toEqual([country.code, [...new Set(sources.map(s => s.licenseSpdx ?? 'unknown'))].sort()])
      expect([country.code, country.licenceRows]).toEqual([country.code, [...new Set(sources.map(s => s.licenceRow))].sort()])
    }
  })

  it('has unique source slugs, and every source is used or listed as blocked', () => {
    expect(bySlug.size).toBe(matrix.sources.length)
    const referenced = new Set(matrix.countries.flatMap(c => [...TIERS.flatMap(t => c[t].sources), ...c.blockedSources, ...(c.regions ?? []).flatMap(r => [...r.address.sources, ...r.street?.sources ?? []])]))
    for (const source of matrix.sources) expect([source.slug, referenced.has(source.slug)]).toEqual([source.slug, true])
  })

  it('says of a source only what a source of that country can make true (#395)', () => {
    for (const country of matrix.countries) {
      const own = new Set([...TIERS.flatMap(t => country[t].sources), ...(country.regions ?? []).flatMap(r => [...r.address.sources, ...r.street?.sources ?? []])])
      for (const gap of country.sourceGaps ?? []) expect([gap.text, gap.sources.filter(slug => !own.has(slug))]).toEqual([gap.text, []])
      // The other texts are shown before any release has these: they name no count of a source to come.
      expect([country.code, country.knownGaps.filter(text => /Overture places, #|known only where a business/.test(text))]).toEqual([country.code, []])
    }
  })

  it('states the United Kingdom level honestly', () => {
    const gb = matrix.countries.find(c => c.code === 'GB')!
    expect(gb.expectedLevel).toBe('street')
    // No register of addresses: OSM waits for counsel, and the food register gives some houses (#380).
    expect(gb.address.sources).toEqual(['osm-gb', 'fsa-gb-food-hygiene'])
    expect(gb.knownGaps.join(' ')).toContain('no open national address register')
  })

  it('splits Germany into 16 Länder, 15 from Overture and Bavaria at street level', () => {
    const de = matrix.countries.find(c => c.code === 'DE')!
    expect(de.regions).toHaveLength(16)
    const overture = de.regions!.filter(r => r.address.sources.every(s => bySlug.get(s)!.provider === 'overture'))
    expect(overture).toHaveLength(15)
    const bavaria = de.regions!.find(r => r.code === 'DE-BY')!
    expect(bavaria.address.sources).toEqual(['osm-de-by'])
    expect(bavaria.street?.sources).toEqual(['basis-dlm-de-by'])
    expect(bavaria.expectedLevel).toBe('street')
  })

  it('assigns owner issues from M22 to M30', () => {
    for (const country of matrix.countries) expect(country.owners.length).toBeGreaterThan(0)
    expect(matrix.countries.find(c => c.code === 'GB')!.owners).toContain('M26')
    expect(matrix.countries.find(c => c.code === 'US')!.owners).toContain('M23')
    expect(matrix.countries.find(c => c.code === 'DE')!.owners).toContain('M25')
    for (const code of ['IE', 'SE', 'HU', 'RO', 'GR', 'BG', 'CY', 'MT'])
      expect(matrix.countries.find(c => c.code === code)!.owners).toContain('M27')
  })
})
