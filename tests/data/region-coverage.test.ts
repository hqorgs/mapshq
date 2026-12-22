import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { measureRegions, parseRegions, regionCoverage } from '../../app/Coverage/regions'
import { conflatedFile } from '../../app/Data/Conflation'
import { duckdbExec } from '../../app/Data/duckdb'

setDefaultTimeout(60_000)

describe('coverage by region (#23, #25)', () => {
  let root: string
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-regions-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('gives every state a ratio, those without a single address first', () => {
    const states = regionCoverage('US', { CA: 14_750_000, Texas: 6_075_000, tx: 0, ZZ: 5 })!
    expect(states).toHaveLength(52)
    expect(states[0]).toMatchObject({ addresses: 0, ratio: 0 })
    expect(states.every(s => s.name && s.homes > 0)).toBe(true)
    expect(states.find(s => s.code === 'US-TX')).toEqual({ code: 'US-TX', name: 'Texas', addresses: 6_075_000, homes: 12_150_000, ratio: 0.5 })
    expect(states.at(-1)).toMatchObject({ code: 'US-CA', ratio: 1 })
  })

  it('reads a Land by the code Overture gives and by name, and puts Bavaria first when it has nothing', () => {
    const all = Object.fromEntries(['BW', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'Thüringen'].map(land => [land, 100_000]))
    const laender = regionCoverage('DE', all)!
    expect(laender).toHaveLength(16)
    expect(laender[0]).toMatchObject({ code: 'DE-BY', name: 'Bayern', addresses: 0 })
    expect(laender.slice(1).every(l => l.addresses === 100_000)).toBe(true)
  })

  it('has no figures for a country without baselines', async () => {
    expect(regionCoverage('FR', { IDF: 1 })).toBeNull()
    expect(await measureRegions(root, 'FR')).toBeNull()
    expect(await measureRegions(root, 'US')).toBeNull()
    expect(parseRegions(null)).toEqual([])
  })

  it('counts conflated house numbers once, and neither duplicates nor bare streets', async () => {
    const file = conflatedFile(root, 'DE')
    mkdirSync(dirname(file), { recursive: true })
    await duckdbExec(`COPY (SELECT * FROM (VALUES ('BE', '1', false), ('BE', '2', false), ('BE', '2', true), ('BE', NULL, false), (NULL, '9', false)) t(region, number, duplicate)) TO '${file}' (FORMAT parquet)`)
    const laender = (await measureRegions(root, 'DE'))!
    expect(laender.find(l => l.code === 'DE-BE')!.addresses).toBe(2)
    expect(laender.reduce((n, l) => n + l.addresses, 0)).toBe(2)
  })
})
