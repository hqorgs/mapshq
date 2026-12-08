/**
 * The common staging schema (#21, docs/data/staging-schema.md).
 *
 * Every address source is converted into these columns by its SQL mapping
 * in `app/Data/sources/`; conflation (#33) and clustering (#34) read only
 * this shape, never a source's own columns.
 */

export const PLACEMENT_VALUES = ['rooftop', 'entrance', 'parcel', 'range', 'unknown'] as const
export type StagingPlacement = typeof PLACEMENT_VALUES[number]

/** Column name to DuckDB type, in file order. */
export const STAGING_COLUMNS = {
  source_slug: 'VARCHAR',
  source_id: 'VARCHAR',
  country: 'VARCHAR',
  region: 'VARCHAR',
  district: 'VARCHAR',
  locality: 'VARCHAR',
  postal_city: 'VARCHAR',
  postcode: 'VARCHAR',
  street: 'VARCHAR',
  number: 'VARCHAR',
  unit: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
  placement: 'VARCHAR',
  retired: 'BOOLEAN',
  street_alt: 'VARCHAR',
} as const

export type StagingColumn = keyof typeof STAGING_COLUMNS
/**
 * Unit postcodes a source publishes on their own (OS Open Names in Great
 * Britain, #26), staged beside its rows for the postcodes step (#30): one row
 * a code, with no addresses behind it.
 */
export const STAGED_POSTCODE_COLUMNS = {
  source_slug: 'VARCHAR',
  code: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
  locality: 'VARCHAR',
  region: 'VARCHAR',
} as const

export const STAGED_POSTCODE_COLUMN_NAMES = Object.keys(STAGED_POSTCODE_COLUMNS) as Array<keyof typeof STAGED_POSTCODE_COLUMNS>

export const STAGING_COLUMN_NAMES = Object.keys(STAGING_COLUMNS) as StagingColumn[]

/** One staged row as it reads back from the Parquet. */
export interface StagedRow {
  source_slug: string
  source_id: string
  country: string
  region: string | null
  district: string | null
  locality: string | null
  postal_city: string | null
  postcode: string | null
  street: string | null
  number: string | null
  unit: string | null
  lat: number
  lon: number
  placement: StagingPlacement
  retired: boolean
  street_alt: string | null
}

export class StagingSchemaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StagingSchemaError'
  }
}

/** A row of DuckDB's `DESCRIBE`. */
export interface DescribedColumn {
  column_name: string
  column_type: string
}

/**
 * Problems with a described column list against `expected` (name to type):
 * one message per missing or mistyped column, naming it. Extra columns are
 * allowed only when `allowExtra` is set.
 */
export function columnProblems(described: readonly DescribedColumn[], expected: Readonly<Record<string, string>>, options: { allowExtra?: boolean, what?: string } = {}): string[] {
  const what = options.what ?? 'staging output'
  const types = new Map(described.map(c => [c.column_name, c.column_type.toUpperCase()]))
  const problems: string[] = []
  for (const [name, type] of Object.entries(expected)) {
    const actual = types.get(name)
    if (actual === undefined)
      problems.push(`${what} is missing required column "${name}" (${type})`)
    else if (!actual.startsWith(type.toUpperCase()))
      problems.push(`${what} column "${name}" is ${actual}, expected ${type}`)
  }
  if (!options.allowExtra) {
    for (const name of types.keys()) {
      if (!(name in expected))
        problems.push(`${what} has unexpected column "${name}"`)
    }
  }
  return problems
}

/** Throws a `StagingSchemaError` naming every missing or mistyped column. */
export function assertColumns(described: readonly DescribedColumn[], expected: Readonly<Record<string, string>>, options: { allowExtra?: boolean, what?: string } = {}): void {
  const problems = columnProblems(described, expected, options)
  if (problems.length > 0)
    throw new StagingSchemaError(problems.join('; '))
}

/** Validates a mapping's output against the staging schema. */
export function assertStagingColumns(described: readonly DescribedColumn[]): void {
  assertColumns(described, STAGING_COLUMNS)
}
