import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { analyzeDeLandCoverage, DE_BY_VERSION_KEY, DE_LAENDER, rankDeLandShortfalls, resolveDeLandCode } from '../../app/Data/sources/de-coverage'
import { quoteSql, stageCountry, stagedFile } from '../../app/Data/Staging'
import { foldText } from '../../app/Search/normalize'

setDefaultTimeout(60_000)

let root: string

describe('Germany & Bavaria coverage (#25)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-de-coverage-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('tracks all 16 German Bundesländer and ranks Bavaria as the top gap when missing', () => {
    expect(DE_LAENDER).toHaveLength(16)
    expect(resolveDeLandCode('Bavaria')).toBe('DE-BY')
    expect(resolveDeLandCode('Bayern')).toBe('DE-BY')
    expect(resolveDeLandCode('NRW')).toBe('DE-NW')

    const ranked = rankDeLandShortfalls({
      'Nordrhein-Westfalen': 8_500_000,
      'Baden-Württemberg': 5_200_000,
      'Berlin': 1_900_000,
      'Bayern': 0,
    })
    expect(ranked[0]!.code).toBe('DE-BY')
    expect(ranked[0]!.status).toBe('gap')
    expect(ranked.find(r => r.code === 'DE-NW')?.status).toBe('covered')
    expect(ranked.find(r => r.code === 'DE-BE')?.status).toBe('covered')
  })

  it('registers de-by for osm-de-by, drops all rows while blocked by counsel gate, and stages when cleared', async () => {
    expect(mappingForSource({ slug: 'osm-de-by', provider: 'osm' })?.name).toBe('de-by')

    const inputParquet = join(root, 'osm-de-by.parquet')
    await duckdbExec(`
      COPY (
        SELECT
          'n1001' AS osm_id,
          'Maximilianstraße' AS street,
          '12' AS housenumber,
          CAST(NULL AS VARCHAR) AS unit,
          '80539' AS postcode,
          'München' AS city,
          'München' AS district,
          CAST(48.1391 AS DOUBLE) AS lat,
          CAST(11.5802 AS DOUBLE) AS lon
        UNION ALL
        SELECT
          'n1002' AS osm_id,
          'Königstraße' AS street,
          '3' AS housenumber,
          CAST(NULL AS VARCHAR) AS unit,
          '90402' AS postcode,
          'Nürnberg' AS city,
          'Nürnberg' AS district,
          CAST(49.4521 AS DOUBLE) AS lat,
          CAST(11.0767 AS DOUBLE) AS lon
      ) TO ${quoteSql(inputParquet)} (
        FORMAT PARQUET,
        KV_METADATA { ${quoteSql(DE_BY_VERSION_KEY)}: '2026-12-01' }
      )
    `)

    // While osm-de-by is blocked (status = counsel), zero rows are staged.
    const blockedBuild = join(root, 'build-blocked')
    const { report: blockedReport } = await stageCountry({
      buildDir: blockedBuild,
      country: 'DE',
      mapping: SOURCE_MAPPINGS['de-by']!,
      input: inputParquet,
      version: '2026-12-01',
      knownSlugs: new Set(['osm-de-by']),
      blockedSlugs: ['osm-de-by'],
    })
    expect(blockedReport.rowsStaged).toBe(0)
    expect(blockedReport.dropped.blocked).toBe(2)

    // Once counsel clears S31, the isolated Bavaria layer stages cleanly.
    const clearedBuild = join(root, 'build-cleared')
    const { report: clearedReport } = await stageCountry({
      buildDir: clearedBuild,
      country: 'DE',
      mapping: SOURCE_MAPPINGS['de-by']!,
      input: inputParquet,
      version: '2026-12-01',
      knownSlugs: new Set(['osm-de-by']),
      blockedSlugs: [],
    })
    expect(clearedReport.rowsStaged).toBe(2)
    expect(clearedReport.sources['osm-de-by']).toBe(2)

    const rows = await Array.fromAsync(duckdbRows<{ region: string, locality: string, street: string }>(`
      SELECT region, locality, street
      FROM read_parquet(${quoteSql(stagedFile(clearedBuild, 'DE', 'de-by'))})
      ORDER BY source_id
    `))
    expect(rows[0]).toEqual({ region: 'Bayern', locality: 'München', street: 'Maximilianstraße' })

    const coverage = await analyzeDeLandCoverage(stagedFile(clearedBuild, 'DE', 'de-by'))
    expect(coverage.find(r => r.code === 'DE-BY')?.stagedAddresses).toBe(2)
  })

  it('folds German street orthography consistently (ß/ss and umlauts)', () => {
    expect(foldText('Friedrichstraße 12')).toBe(foldText('Friedrichstrasse 12'))
    expect(foldText('Königstraße 3, Nürnberg')).toBe('konigstrasse 3 nurnberg')
    expect(foldText('Maximilianstraße 12, München')).toBe('maximilianstrasse 12 munchen')
  })
})
