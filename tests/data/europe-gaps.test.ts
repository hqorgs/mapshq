import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { EUROPE_GAP_COUNTRIES, OSM_GAP_SLUGS, OSM_GAP_VERSION_KEY } from '../../app/Data/sources/osm-gap'
import { quoteSql, stageCountry, stagedFile } from '../../app/Data/Staging'

setDefaultTimeout(60_000)

let root: string

describe('Europe gap countries & isolated OSM gap layer (#27)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-osm-gap-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('registers osm-gap for the five S31 country slugs and documents the seven countries without an open source', () => {
    for (const slug of OSM_GAP_SLUGS)
      expect(mappingForSource({ slug, provider: 'osm' })?.name).toBe('osm-gap')

    const codes = EUROPE_GAP_COUNTRIES.map(c => c.country).sort()
    expect(codes).toEqual(['BG', 'CY', 'HU', 'IE', 'MT', 'RO', 'SE'])
  })

  it('drops rows when blocked by S31 counsel gate and stages isolated rows once cleared', async () => {
    const parquet = join(root, 'osm-gap.parquet')
    await duckdbExec(`
      COPY (
        SELECT
          'n2001' AS osm_id,
          'IE' AS country,
          'Leinster' AS region,
          'Dublin' AS district,
          'Dublin' AS city,
          'D02 X285' AS postcode,
          'O''Connell Street Upper' AS street,
          'Sráid Uí Chonaill Uachtarach' AS street_alt,
          '14' AS housenumber,
          CAST(NULL AS VARCHAR) AS unit,
          CAST(53.3501 AS DOUBLE) AS lat,
          CAST(-6.2603 AS DOUBLE) AS lon
      ) TO ${quoteSql(parquet)} (
        FORMAT PARQUET,
        KV_METADATA { ${quoteSql(OSM_GAP_VERSION_KEY)}: '2026-12-01' }
      )
    `)

    const blocked = await stageCountry({
      buildDir: join(root, 'blocked'),
      country: 'IE',
      mapping: SOURCE_MAPPINGS['osm-gap']!,
      input: parquet,
      version: '2026-12-01',
      knownSlugs: new Set(['osm-ie']),
      blockedSlugs: ['osm-ie'],
    })
    expect(blocked.report.rowsStaged).toBe(0)
    expect(blocked.report.dropped.blocked).toBe(1)

    const clearedDir = join(root, 'cleared')
    const cleared = await stageCountry({
      buildDir: clearedDir,
      country: 'IE',
      mapping: SOURCE_MAPPINGS['osm-gap']!,
      input: parquet,
      version: '2026-12-01',
      knownSlugs: new Set(['osm-ie']),
      blockedSlugs: [],
    })
    expect(cleared.report.rowsStaged).toBe(1)
    expect(cleared.report.sources['osm-ie']).toBe(1)

    const rows = await Array.fromAsync(duckdbRows<{ source_slug: string, street: string, street_alt: string, postcode: string }>(`
      SELECT source_slug, street, street_alt, postcode
      FROM read_parquet(${quoteSql(stagedFile(clearedDir, 'IE', 'osm-gap'))})
    `))
    expect(rows[0]).toEqual({
      source_slug: 'osm-ie',
      street: 'O\'Connell Street Upper',
      street_alt: 'Sráid Uí Chonaill Uachtarach',
      postcode: 'D02 X285',
    })
  })
})
