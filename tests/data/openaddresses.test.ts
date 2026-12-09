import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { isAdmissibleOpenAddressesSource, OPENADDRESSES_EUROPEAN_SOURCES, openAddressesRulesForCountry, prepareOpenAddresses } from '../../app/Data/sources/openaddresses'
import { quoteSql, stageCountry, stagedFile } from '../../app/Data/Staging'

setDefaultTimeout(60_000)

let root: string

describe('OpenAddresses licence-filtered European staging (#24)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-openaddresses-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('registers the openaddresses mapping and blocks PT, LI, and any share-alike source', () => {
    expect(mappingForSource({ slug: 'oa-es-gap', provider: 'openaddresses' })?.name).toBe('openaddresses')
    expect(openAddressesRulesForCountry('PT')).toEqual([])
    expect(openAddressesRulesForCountry('LI')).toEqual([])
    expect(openAddressesRulesForCountry('ES')).toEqual([{ pattern: 'es/cat-countrywide', slug: 'overture-es-ign' }])

    expect(isAdmissibleOpenAddressesSource({
      sourceKey: 'xx/sharealike',
      country: 'ES',
      slug: 'overture-es-ign',
      licenceRow: 'S13',
      shareAlike: true,
      status: 'approved',
      note: 'Share-alike must be rejected',
    })).toBe(false)
  })

  it('refuses blocked, unknown, or share-alike inputs during prepareOpenAddresses', async () => {
    const csv = join(root, 'dummy.csv')
    writeFileSync(csv, 'LON,LAT,NUMBER,STREET,UNIT,CITY,DISTRICT,REGION,POSTCODE,ID,HASH\n-9.1393,38.7223,1,Rua Augusta,,Lisboa,,Lisboa,1100-048,1,h1\n')

    await expect(prepareOpenAddresses({
      version: '2026-12',
      dir: join(root, 'blocked-pt'),
      inputs: [{ sourceKey: 'pt/countrywide', country: 'PT', csvPath: csv }],
    })).rejects.toThrow('blocked under licence row S21')

    await expect(prepareOpenAddresses({
      version: '2026-12',
      dir: join(root, 'unknown'),
      inputs: [{ sourceKey: 'zz/unreviewed', country: 'ES', csvPath: csv }],
    })).rejects.toThrow('not in the licence-reviewed registry')

    await expect(prepareOpenAddresses({
      version: '2026-12',
      dir: join(root, 'sharealike'),
      inputs: [{ sourceKey: 'es/sa', country: 'ES', csvPath: csv }],
      registry: [{
        sourceKey: 'es/sa',
        country: 'ES',
        slug: 'overture-es-ign',
        licenceRow: 'S13',
        shareAlike: true,
        status: 'approved',
        note: 'sa test',
      }],
    })).rejects.toThrow('share-alike')
  })

  it('stages approved European OpenAddresses CSV rows into the common staging schema', async () => {
    const csv = join(root, 'es-gap.csv')
    writeFileSync(csv, [
      'LON,LAT,NUMBER,STREET,UNIT,CITY,DISTRICT,REGION,POSTCODE,ID,HASH',
      '-3.7038,40.4168,1,Calle Mayor,2A,Madrid,Madrid,Comunidad de Madrid,28013,es-1,hash-1',
      '-3.6883,40.4192,42,Calle de Alcalá,,Madrid,Madrid,Comunidad de Madrid,28014,es-2,hash-2',
    ].join('\n'))

    const parquet = await prepareOpenAddresses({
      version: '2026-12',
      dir: join(root, 'es-prepared'),
      inputs: [{ sourceKey: 'es/cat-countrywide', country: 'ES', csvPath: csv }],
    })

    const buildDir = join(root, 'build-es')
    const { report } = await stageCountry({
      buildDir,
      country: 'ES',
      mapping: SOURCE_MAPPINGS.openaddresses!,
      input: parquet,
      version: '2026-12',
      knownSlugs: new Set(['overture-es-ign']),
      blockedSlugs: [],
    })

    expect(report.rowsStaged).toBe(2)
    expect(report.sources['overture-es-ign']).toBe(2)

    const rows = await Array.fromAsync(duckdbRows<{
      source_slug: string
      source_id: string
      street: string
      number: string
      unit: string | null
      locality: string
      postcode: string
    }>(`SELECT source_slug, source_id, street, number, unit, locality, postcode FROM read_parquet(${quoteSql(stagedFile(buildDir, 'ES', 'openaddresses'))}) ORDER BY source_id`))

    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      source_slug: 'overture-es-ign',
      source_id: 'es-1',
      street: 'Calle Mayor',
      number: '1',
      unit: '2A',
      locality: 'Madrid',
      postcode: '28013',
    })
    expect(OPENADDRESSES_EUROPEAN_SOURCES.some(e => e.country === 'PT' && e.status === 'blocked')).toBe(true)
  })
})
