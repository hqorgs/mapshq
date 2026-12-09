/**
 * Germany (16 Bundesländer) coverage analysis and Bavaria gap layer (#25).
 *
 * Fifteen German Länder publish open house-coordinate registers included in
 * Overture under CC BY 4.0 (S12), DL-DE-BY-2.0 (S14), and DL-DE-ZERO-2.0 (S15).
 * Bavaria (Bayern) is the sole Land missing an open-data house-coordinate feed
 * in Overture and sits behind the isolated OSM gap layer `osm-de-by` (S31,
 * awaiting counsel sign-off).
 */

import { duckdbRows } from '../duckdb'

export const DE_BY_VERSION_KEY = 'mapshq.de_by.version'

export const DE_BY_INPUT_COLUMNS: Readonly<Record<string, string>> = {
  osm_id: 'VARCHAR',
  street: 'VARCHAR',
  housenumber: 'VARCHAR',
  unit: 'VARCHAR',
  postcode: 'VARCHAR',
  city: 'VARCHAR',
  district: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
}

export interface DeLandInfo {
  code: string
  name: string
  englishName: string
  households: number
  licenceRow: 'S12' | 'S14' | 'S15' | 'S31'
  overtureCovered: boolean
  aliases: readonly string[]
}

/**
 * Household baselines across all 16 German Bundesländer (Destatis Mikrozensus,
 * rounded to thousands) paired with their licence rows from
 * `docs/legal/data-licences.md`.
 */
export const DE_LAENDER: readonly DeLandInfo[] = [
  { code: 'DE-BW', name: 'Baden-Württemberg', englishName: 'Baden-Wurttemberg', households: 5_460_000, licenceRow: 'S14', overtureCovered: true, aliases: ['bw', 'baden-württemberg', 'baden-wuerttemberg'] },
  { code: 'DE-BY', name: 'Bayern', englishName: 'Bavaria', households: 6_590_000, licenceRow: 'S31', overtureCovered: false, aliases: ['by', 'bayern', 'bavaria'] },
  { code: 'DE-BE', name: 'Berlin', englishName: 'Berlin', households: 2_030_000, licenceRow: 'S15', overtureCovered: true, aliases: ['be', 'berlin'] },
  { code: 'DE-BB', name: 'Brandenburg', englishName: 'Brandenburg', households: 1_280_000, licenceRow: 'S14', overtureCovered: true, aliases: ['bb', 'brandenburg'] },
  { code: 'DE-HB', name: 'Bremen', englishName: 'Bremen', households: 365_000, licenceRow: 'S12', overtureCovered: true, aliases: ['hb', 'bremen'] },
  { code: 'DE-HH', name: 'Hamburg', englishName: 'Hamburg', households: 1_015_000, licenceRow: 'S14', overtureCovered: true, aliases: ['hh', 'hamburg'] },
  { code: 'DE-HE', name: 'Hessen', englishName: 'Hesse', households: 3_150_000, licenceRow: 'S15', overtureCovered: true, aliases: ['he', 'hessen', 'hesse'] },
  { code: 'DE-MV', name: 'Mecklenburg-Vorpommern', englishName: 'Mecklenburg-Western Pomerania', households: 860_000, licenceRow: 'S12', overtureCovered: true, aliases: ['mv', 'mecklenburg-vorpommern'] },
  { code: 'DE-NI', name: 'Niedersachsen', englishName: 'Lower Saxony', households: 4_010_000, licenceRow: 'S12', overtureCovered: true, aliases: ['ni', 'niedersachsen', 'lower saxony'] },
  { code: 'DE-NW', name: 'Nordrhein-Westfalen', englishName: 'North Rhine-Westphalia', households: 8_940_000, licenceRow: 'S15', overtureCovered: true, aliases: ['nw', 'nrw', 'nordrhein-westfalen', 'north rhine-westphalia'] },
  { code: 'DE-RP', name: 'Rheinland-Pfalz', englishName: 'Rhineland-Palatinate', households: 2_010_000, licenceRow: 'S14', overtureCovered: true, aliases: ['rp', 'rheinland-pfalz', 'rhineland-palatinate'] },
  { code: 'DE-SL', name: 'Saarland', englishName: 'Saarland', households: 505_000, licenceRow: 'S14', overtureCovered: true, aliases: ['sl', 'saarland'] },
  { code: 'DE-SN', name: 'Sachsen', englishName: 'Saxony', households: 2_170_000, licenceRow: 'S14', overtureCovered: true, aliases: ['sn', 'sachsen', 'saxony'] },
  { code: 'DE-ST', name: 'Sachsen-Anhalt', englishName: 'Saxony-Anhalt', households: 1_160_000, licenceRow: 'S14', overtureCovered: true, aliases: ['st', 'sachsen-anhalt', 'saxony-anhalt'] },
  { code: 'DE-SH', name: 'Schleswig-Holstein', englishName: 'Schleswig-Holstein', households: 1_490_000, licenceRow: 'S12', overtureCovered: true, aliases: ['sh', 'schleswig-holstein'] },
  { code: 'DE-TH', name: 'Thüringen', englishName: 'Thuringia', households: 1_120_000, licenceRow: 'S14', overtureCovered: true, aliases: ['th', 'thüringen', 'thueringen', 'thuringia'] },
]

export interface DeLandCoverageRow {
  code: string
  name: string
  households: number
  stagedAddresses: number
  ratio: number
  shortfall: number
  licenceRow: DeLandInfo['licenceRow']
  status: 'covered' | 'partial' | 'gap'
}

/** Resolves a German Land name, ISO 3166-2 code, or abbreviation to its canonical `DE-XX` code. */
export function resolveDeLandCode(raw: string): string | undefined {
  const key = raw.trim().toLowerCase()
  for (const land of DE_LAENDER) {
    if (land.code.toLowerCase() === key || land.name.toLowerCase() === key || land.englishName.toLowerCase() === key || land.aliases.includes(key))
      return land.code
  }
  return undefined
}

/** Ranks all 16 German Länder by address shortfall against household baselines. */
export function rankDeLandShortfalls(countsByLand: Readonly<Record<string, number>>): DeLandCoverageRow[] {
  const normalized = new Map<string, number>()
  for (const [k, v] of Object.entries(countsByLand)) {
    const code = resolveDeLandCode(k)
    if (code)
      normalized.set(code, (normalized.get(code) ?? 0) + Math.max(0, Math.floor(v)))
  }

  return DE_LAENDER.map((land) => {
    const stagedAddresses = normalized.get(land.code) ?? 0
    const ratio = land.households > 0 ? stagedAddresses / land.households : 0
    const shortfall = Math.max(0, land.households - stagedAddresses)
    const status: DeLandCoverageRow['status'] = ratio >= 0.75 ? 'covered' : ratio >= 0.35 ? 'partial' : 'gap'
    return {
      code: land.code,
      name: land.name,
      households: land.households,
      stagedAddresses,
      ratio: Number(ratio.toFixed(4)),
      shortfall,
      licenceRow: land.licenceRow,
      status,
    }
  }).sort((a, b) => b.shortfall - a.shortfall || a.ratio - b.ratio || a.code.localeCompare(b.code))
}

const quoteSql = (s: string): string => `'${s.replaceAll('\'', '\'\'')}'`

/** Aggregates staged German address counts per Land from one or more staged Parquet files. */
export async function analyzeDeLandCoverage(stagedParquetGlob: string): Promise<DeLandCoverageRow[]> {
  const counts: Record<string, number> = {}
  for await (const row of duckdbRows<{ region: string, n: number | bigint }>(`
    SELECT trim(region) AS region, count(*) AS n
    FROM read_parquet(${quoteSql(stagedParquetGlob)})
    WHERE country = 'DE' AND region IS NOT NULL AND trim(region) != ''
    GROUP BY trim(region)
  `)) {
    counts[row.region] = Number(row.n)
  }
  return rankDeLandShortfalls(counts)
}
