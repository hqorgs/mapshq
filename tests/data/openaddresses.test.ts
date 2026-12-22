import type { OpenAddressesSource } from '../../app/Data/sources/openaddresses'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { OPENADDRESSES_SOURCES, OPENADDRESSES_VERSION, openAddressesRulesForCountry, prepareOpenAddresses } from '../../app/Data/sources/openaddresses'
import { quoteSql, stageCountry, stagedFile } from '../../app/Data/Staging'
import { foldText } from '../../app/Search/normalize'
import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import matrixJson from '../../database/data/coverage-matrix.json'
import municipalities from '../../database/data/gr-municipalities.json'
import { zipBytes } from '../fixtures/ip'

setDefaultTimeout(60_000)

const greece = OPENADDRESSES_SOURCES.find(s => s.sourceKey === 'gr/countrywide')!

/** Rows as the Hellenic Cadastre's file has them. */
const GREEK_CSV = [
  'STREET,NUMBER,CITY,MUN_CODE,LON,LAT',
  'ΕΡΜΟΥ,12,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7300,37.9763',
  'ΕΡΜΟΥ,12,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7300,37.9763', // the same declaration twice
  '28ΗΣ  ΟΚΤΩΒΡΙΟΥ,"42α,",ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7320,37.9890',
  'ΕΓΝΑΤΙΑΣ,1-3,ΔΗΜΟΣ ΠΕΛΛΑΣ,1003,22.4100,40.7900',
  'ΚΑΡΑΟΛΗ & ΔΗΜΗΤΡΙΟΥ,1,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7310,37.9800',
  'ΚΑΡΑΟΛΗ & ΔΗΜΗΤΡΙΟΥ,2,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7311,37.9801',
  'ΚΑΡΑΟΛΗ ΚΑΙ ΔΗΜΗΤΡΙΟΥ,3,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7312,37.9802',
  'ΣΤΑΥΡΟΥ ΓΕΩΡΓΙΟΥ & ΚΥΠΡΟΥ,2,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7330,37.9810', // a corner
  'ΕΡΜΟΥ,,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7301,37.9764', // no number
  'ΕΡΜΟΥ,0,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7302,37.9765',
  'ΡΟΔΟΥ,090206914,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7303,37.9766', // a cadastral code
  'ΦΕΡΕΣ ΑΝΑΝΑΔΑΣΜΟΣ ΑΝΑ 1994,12,ΔΗΜΟΣ ΑΛΕΞΑΝΔΡΟΥΠΟΛΗΣ,0301,26.1700,40.8900', // land redistribution
  'ΑΤ 155,7,ΔΗΜΟΣ ΑΘΗΝΑΙΩΝ,4501,23.7304,37.9767', // a plot
].join('\n')

function served(csv: string, over: Partial<OpenAddressesSource> = {}): { sources: OpenAddressesSource[], fetch: typeof fetch } {
  const zip = zipBytes([{ name: 'gr_countrywide_addresses.csv', text: csv }])
  return {
    sources: [{ ...greece, sha256: new Bun.CryptoHasher('sha256').update(zip).digest('hex'), ...over }],
    fetch: (async () => new Response(zip)) as unknown as typeof fetch,
  }
}

let root: string

describe('OpenAddresses sources (#24, #27)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-openaddresses-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('lists only sources whose own licence row is approved, without share-alike, at a pinned file', () => {
    const matrix = matrixJson as CoverageMatrix
    for (const s of OPENADDRESSES_SOURCES) {
      const row = matrix.sources.find(m => m.slug === s.slug)!
      expect([s.sourceKey, row.licenceRow, row.country, row.provider]).toEqual([s.sourceKey, s.licenceRow, s.country, 'openaddresses'])
      expect(['approved', 'conditional']).toContain(row.status)
      expect(s.shareAlike || row.shareAlike).toBe(false)
      expect(s.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(new URL(s.url).protocol).toBe('https:')
      // A country Overture has is not staged twice.
      expect(matrix.countries.find(c => c.code === s.country)!.inOverture).toBe(false)
    }
    expect(mappingForSource({ slug: 'openaddresses-gr', provider: 'openaddresses' })?.name).toBe('openaddresses')
    expect(openAddressesRulesForCountry('gr')).toEqual([{ pattern: 'gr/countrywide', slug: 'openaddresses-gr' }])
    expect(openAddressesRulesForCountry('PT')).toEqual([])
    expect(openAddressesRulesForCountry('GR', [{ ...greece, shareAlike: true }])).toEqual([])
  })

  it('stages the Greek register: real addresses kept and cleaned, land, corners and codes left out', async () => {
    const dir = join(root, 'src')
    const { sources, fetch } = served(GREEK_CSV)
    const parquet = await prepareOpenAddresses({ version: OPENADDRESSES_VERSION, dir, sources, fetch })
    expect(readdirSync(dir)).toEqual(['openaddresses.parquet'])
    // A second build of the release reads the file it has.
    expect(await prepareOpenAddresses({ version: OPENADDRESSES_VERSION, dir, sources, fetch: (() => { throw new Error('should not fetch') }) as unknown as typeof globalThis.fetch })).toBe(parquet)

    const buildDir = join(root, 'build')
    const { report } = await stageCountry({ buildDir, country: 'GR', mapping: SOURCE_MAPPINGS.openaddresses!, input: parquet, version: OPENADDRESSES_VERSION, knownSlugs: new Set(['openaddresses-gr']), blockedSlugs: [] })
    expect(report.sources).toEqual({ 'openaddresses-gr': 6 })
    expect(report.schemaVersion).toBe(OPENADDRESSES_VERSION)

    const rows = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT street, number, locality, postal_city, postcode FROM read_parquet(${quoteSql(stagedFile(buildDir, 'GR', 'openaddresses'))}) ORDER BY street, number`))
    expect(rows).toEqual([
      { street: '28ΗΣ ΟΚΤΩΒΡΙΟΥ', number: '42Α', locality: 'Αθήνα', postal_city: null, postcode: null },
      { street: 'ΕΓΝΑΤΙΑΣ', number: '1-3', locality: 'Πέλλα', postal_city: 'Γιαννιτσά', postcode: null },
      { street: 'ΕΡΜΟΥ', number: '12', locality: 'Αθήνα', postal_city: null, postcode: null },
      { street: 'ΚΑΡΑΟΛΗ ΚΑΙ ΔΗΜΗΤΡΙΟΥ', number: '1', locality: 'Αθήνα', postal_city: null, postcode: null },
      { street: 'ΚΑΡΑΟΛΗ ΚΑΙ ΔΗΜΗΤΡΙΟΥ', number: '2', locality: 'Αθήνα', postal_city: null, postcode: null },
      { street: 'ΚΑΡΑΟΛΗ ΚΑΙ ΔΗΜΗΤΡΙΟΥ', number: '3', locality: 'Αθήνα', postal_city: null, postcode: null },
    ])
  })

  it('refuses another release, other bytes, a changed file and share-alike data, and leaves nothing behind', async () => {
    const dir = join(root, 'refused')
    const ok = served(GREEK_CSV)
    await expect(prepareOpenAddresses({ version: '2027-01-01', dir, ...ok })).rejects.toThrow(`pinned to ${OPENADDRESSES_VERSION}`)
    await expect(prepareOpenAddresses({ version: OPENADDRESSES_VERSION, dir, ...served(GREEK_CSV, { sha256: '0'.repeat(64) }) })).rejects.toThrow('not the reviewed')
    await expect(prepareOpenAddresses({ version: OPENADDRESSES_VERSION, dir, ...served(GREEK_CSV.replace('MUN_CODE', 'CODE')) })).rejects.toThrow('has no MUN_CODE column')
    await expect(prepareOpenAddresses({ version: OPENADDRESSES_VERSION, dir, ...served(GREEK_CSV, { shareAlike: true }) })).rejects.toThrow('share-alike')
    await expect(prepareOpenAddresses({ version: OPENADDRESSES_VERSION, dir, ...served(GREEK_CSV.replaceAll('4501', '9999')) })).rejects.toThrow('municipality 9999 is not in')
    await expect(prepareOpenAddresses({ version: OPENADDRESSES_VERSION, dir, sources: ok.sources, fetch: (async () => new Response('gone', { status: 404 })) as unknown as typeof fetch })).rejects.toThrow('HTTP 404')
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
  })

  it('names every municipality by the word its register name is the genitive of', () => {
    // Historic or fuller names that do not share the stem's first letters part for part.
    const irregular: Record<string, string> = { '2801': 'Λιβαδειά', '3801': 'Μεσολόγγι', '4508': 'Νέα Φιλαδέλφεια - Νέα Χαλκηδόνα' }
    const seen = new Set<string>()
    for (const [code, m] of Object.entries(municipalities as Record<string, { register: string, name: string, town?: string }>)) {
      expect(code).toMatch(/^\d{4}$/)
      expect([code, seen.has(m.name)]).toEqual([code, false])
      seen.add(m.name)
      expect(m.town).not.toBe(m.name)
      if (irregular[code]) {
        expect(m.name).toBe(irregular[code])
        continue
      }
      const register = m.register.split(' - ').map(foldText)
      const name = m.name.split(' - ').map(foldText)
      expect([code, name.length]).toEqual([code, register.length])
      name.forEach((part, i) => expect([code, part.slice(0, 3)]).toEqual([code, register[i]!.slice(0, 3)]))
    }
    expect(seen.size).toBe(287)
  })
})
