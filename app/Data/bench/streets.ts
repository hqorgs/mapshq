/**
 * Benchmark B0 (#4): how many Tier 1 street documents North America and
 * Europe produce from the Overture addresses theme.
 *
 * The fold here is provisional (lowercase, strip diacritics, collapse
 * whitespace). The real normalizer is #31; this only has to be close enough
 * to size the index.
 */

/** Launch countries present in Overture, ISO 3166-1 alpha-2. */
export const LAUNCH_COUNTRIES = [
  // North America (Greenland is geographically North American)
  'US', 'CA', 'MX', 'GL',
  // Europe
  'AT', 'BE', 'CH', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FO', 'FR', 'HR', 'IS',
  'IT', 'LI', 'LT', 'LU', 'LV', 'NL', 'NO', 'PL', 'PT', 'RS', 'SI', 'SK',
] as const

/** A gap country's Tier 1 street documents as its own source built them: already split, so never scaled. */
export interface GapMeasurement {
  documents: number
  /** Address points behind them (0 for a street-only source). */
  addresses: number
  basis: string
}

/**
 * Launch countries or regions Overture does not carry. A row is an estimate
 * from an address count and the measured addresses per street until its own
 * source has been built (#25, #26, #27); then it is that build's measurement.
 */
export const OVERTURE_GAPS: Array<{ name: string, addresses: number, source: string, measured?: GapMeasurement }> = [
  {
    name: 'United Kingdom',
    addresses: 30_000_000,
    source: 'about 30M postal delivery points (Royal Mail PAF scale)',
    measured: { documents: 880_067, addresses: 0, basis: 'OS Open Names 2026-10 (#26): 884,116 named roads, 880,067 street documents after conflation and clustering; Great Britain only, no house-level addresses' },
  },
  { name: 'Ireland', addresses: 2_200_000, source: 'about 2.2M residential and commercial addresses (Eircode scale)' },
  { name: 'Sweden', addresses: 4_500_000, source: 'about 4.5M addresses' },
  { name: 'Hungary', addresses: 4_500_000, source: 'about 4.5M addresses' },
  { name: 'Romania', addresses: 9_000_000, source: 'about 9M addresses' },
  { name: 'Greece', addresses: 6_000_000, source: 'about 6M addresses' },
  { name: 'Germany: Bavaria', addresses: 3_500_000, source: 'about 3.5M addresses (no Overture source for the Land)' },
]

export function overturePath(release: string): string {
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release))
    throw new Error(`Not an Overture release id: ${release} (expected e.g. 2026-11-18.0)`)
  return `s3://overturemaps-us-west-2/release/${release}/theme=addresses/type=address/*`
}

/** The provisional fold, as a DuckDB expression over a varchar column. */
export function foldSql(column: string): string {
  return `regexp_replace(lower(strip_accents(trim(${column}))), '\\s+', ' ', 'g')`
}

const quoteList = (codes: readonly string[]): string => codes.map(c => `'${c.replace(/[^A-Z]/g, '')}'`).join(', ')

/** One row per launch country: rows, distinct street keys, missing street, missing number. */
export function countsSql(release: string, countries: readonly string[] = LAUNCH_COUNTRIES): string {
  return `
WITH a AS (
  SELECT
    country,
    street,
    number,
    ${foldSql('coalesce(address_levels[1].value, \'\')')} AS region,
    ${foldSql('coalesce(postal_city, address_levels[len(address_levels)].value, \'\')')} AS locality,
    ${foldSql('street')} AS street_fold
  FROM read_parquet('${overturePath(release)}')
  WHERE country IN (${quoteList(countries)})
)
SELECT
  country,
  count(*) AS addresses,
  count(DISTINCT country || '|' || region || '|' || locality || '|' || street_fold) FILTER (WHERE street IS NOT NULL AND street <> '') AS street_keys,
  count(*) FILTER (WHERE street IS NULL OR street = '') AS no_street,
  count(*) FILTER (WHERE number IS NULL OR number = '') AS no_number
FROM a
GROUP BY country
ORDER BY addresses DESC`
}

/**
 * Bounds on how much the 1.5 km same-name split rule (#34) inflates the raw
 * key count, measured on one country: the ratio of distinct (key, grid cell)
 * pairs to distinct keys, for a fine cell (1.5 km, an upper bound: a long
 * street crosses several cells) and a coarse cell (6 km, a lower bound).
 */
export function splitSql(release: string, country: string): string {
  const cell = (km: number): string => {
    const lat = km / 111.32
    return `cast(floor(bbox.ymin / ${lat}) AS bigint) || ':' || cast(floor(bbox.xmin * cos(radians(bbox.ymin)) / ${lat}) AS bigint)`
  }
  return `
WITH a AS (
  SELECT
    bbox,
    ${foldSql('coalesce(address_levels[1].value, \'\')')} || '|' || ${foldSql('coalesce(postal_city, address_levels[len(address_levels)].value, \'\')')} || '|' || ${foldSql('street')} AS k
  FROM read_parquet('${overturePath(release)}')
  WHERE country = '${country.replace(/[^A-Z]/g, '')}' AND street IS NOT NULL AND street <> ''
)
SELECT
  count(DISTINCT k) AS keys,
  count(DISTINCT k || '#' || ${cell(1.5)}) AS keys_fine,
  count(DISTINCT k || '#' || ${cell(6)}) AS keys_coarse
FROM a`
}

export interface CountryCount { country: string, addresses: number, street_keys: number, no_street: number, no_number: number }
export interface SplitBounds { country: string, keys: number, keys_fine: number, keys_coarse: number }

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US')

/** The committed report, docs/benchmarks/b0.md. */
export function renderReport(input: { release: string, counts: CountryCount[], split: SplitBounds, query: string, splitQuery: string, measuredAt: string }): string {
  const { counts, split } = input
  const measured = counts.reduce((s, c) => ({ addresses: s.addresses + c.addresses, keys: s.keys + c.street_keys }), { addresses: 0, keys: 0 })
  const perStreet = measured.addresses / measured.keys
  const lower = split.keys_coarse / split.keys
  const upper = split.keys_fine / split.keys
  const estimated = OVERTURE_GAPS.filter(g => !g.measured)
  const built = OVERTURE_GAPS.filter(g => g.measured)
  const gapKeys = estimated.reduce((s, g) => s + g.addresses / perStreet, 0)
  const gapDocuments = built.reduce((s, g) => s + g.measured!.documents, 0)
  const raw = measured.keys + gapKeys
  const low = raw * lower + gapDocuments
  const high = raw * upper + gapDocuments
  const lines = [
    '# Benchmark B0: street documents for North America and Europe',
    '',
    `Overture release \`${input.release}\`, measured ${input.measuredAt} with \`buddy bench:streets\` (#4).`,
    '',
    '## Verdict',
    '',
    `- Measured street keys (provisional fold): **${fmt(measured.keys)}** from ${fmt(measured.addresses)} addresses in ${counts.length} countries, ${perStreet.toFixed(1)} addresses per key.`,
    `- Estimated keys for countries Overture lacks: **${fmt(gapKeys)}** (estimates, see below).`,
    ...(built.length ? [`- Street documents built from the gap countries' own sources: **${fmt(gapDocuments)}** (${built.map(g => g.name).join(', ')}; measured, not scaled by the split factor).`] : []),
    `- 1.5 km split factor, measured on ${split.country}: between **${lower.toFixed(3)}** (6 km cells) and **${upper.toFixed(3)}** (1.5 km cells).`,
    `- Tier 1 street documents: **${fmt(low)} to ${fmt(high)}**, against the gate of 35,000,000: **${high <= 35e6 ? 'PASS' : low <= 35e6 ? 'PASS at the lower bound only, recheck with #34' : 'FAIL, reopen #3'}**.`,
    '',
    'Distinct counts are exact (`count(DISTINCT ...)`). DuckDB\'s `approx_count_distinct` was tried first and was off by up to 15% on these keys, so it is not used.',
    '',
    '## Measured countries',
    '',
    '| Country | Addresses | Street keys | Addresses per key | No street | No number |',
    '|---|---:|---:|---:|---:|---:|',
    ...counts.map(c => `| ${c.country} | ${fmt(c.addresses)} | ${fmt(c.street_keys)} | ${(c.addresses / Math.max(1, c.street_keys)).toFixed(1)} | ${fmt(c.no_street)} | ${fmt(c.no_number)} |`),
    `| **Total** | **${fmt(measured.addresses)}** | **${fmt(measured.keys)}** | **${perStreet.toFixed(1)}** | | |`,
    '',
    '## Estimated rows (not in Overture)',
    '',
    `Street keys = addresses / ${perStreet.toFixed(1)} (the measured average). These are estimates and must be replaced by measurements once each source is chosen (#25, #26, #27).`,
    '',
    '| Country or region | Addresses (estimate) | Street keys (estimate) | Basis |',
    '|---|---:|---:|---|',
    ...estimated.map(g => `| ${g.name} | ${fmt(g.addresses)} | ${fmt(g.addresses / perStreet)} | ${g.source} |`),
    ...(built.length
      ? [
          '',
          '## Measured gap countries',
          '',
          '| Country or region | Addresses | Street documents | Basis |',
          '|---|---:|---:|---|',
          ...built.map(g => `| ${g.name} | ${fmt(g.measured!.addresses)} | ${fmt(g.measured!.documents)} | ${g.measured!.basis} |`),
        ]
      : []),
    '',
    '## Queries',
    '',
    'Counts:',
    '',
    '```sql',
    input.query.trim(),
    '```',
    '',
    'Split bounds:',
    '',
    '```sql',
    input.splitQuery.trim(),
    '```',
    '',
  ]
  return lines.join('\n')
}
