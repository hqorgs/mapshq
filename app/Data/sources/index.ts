/**
 * Source mappings (#21): how each kind of source file becomes staging rows.
 *
 * A mapping is a DuckDB SQL file in this directory plus the metadata the
 * staging step needs around it: where a release's files live, which input
 * columns the SQL reads (checked before it runs, so a missing column fails
 * with its name), how to read the schema version, and how a row's
 * per-record source (`source_key`) maps to a `DataSource` slug.
 *
 * The SQL selects every staging column except `source_slug`, plus
 * `source_key`; staging joins `source_key` to the slug table itself. It may
 * use these placeholders, substituted as quoted SQL literals:
 * `{{input}}` (the files to read) and `{{country}}` (ISO alpha-2).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OVERTURE_DATASETS, OVERTURE_SUPPORTED_SCHEMA_MAJORS, overtureAddressesPath } from './overture'

export interface SourceMapping {
  /** File name without `.sql`, also the staged file name: `stage/country=XX/<name>.parquet`. */
  name: string
  /** `DataSource.provider` values this mapping stages. */
  providers: readonly string[]
  /** The files of one release version. */
  input: (version: string) => string
  /** Read the input through httpfs. */
  s3: boolean
  /** Input columns the SQL reads, name to DuckDB type prefix. */
  inputColumns: Readonly<Record<string, string>>
  /**
   * Rules from per-record source key to `DataSource` slug, per country; the
   * first matching rule wins. A key no rule matches fails the staging run:
   * every source must pass the licence review (docs/legal/data-licences.md)
   * before its rows are staged.
   */
  sourceSlugs: (country: string) => readonly SourceRule[]
  /**
   * Checks the input's schema version; throws when the mapping does not
   * support it. Receives the Parquet key-value metadata of one input file.
   */
  checkSchemaVersion?: (metadata: Readonly<Record<string, string>>) => string
}

/** `pattern` is matched against the whole key; `*` matches any run of characters. */
export interface SourceRule {
  pattern: string
  slug: string
}

/** The slug of the first rule matching `key`, or undefined. */
export function resolveSourceSlug(rules: readonly SourceRule[], key: string | null): string | undefined {
  if (key === null)
    return undefined
  for (const rule of rules) {
    const re = new RegExp(`^${rule.pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
    if (re.test(key))
      return rule.slug
  }
  return undefined
}

export class SourceMappingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SourceMappingError'
  }
}

/** Parses Overture's `schema_versions` file metadata and checks the major version. */
export function checkOvertureSchemaVersion(metadata: Readonly<Record<string, string>>): string {
  const raw = metadata.schema_versions
  if (!raw)
    throw new SourceMappingError('Overture file has no schema_versions metadata; cannot tell which schema it uses')
  let versions: Record<string, string>
  try {
    versions = JSON.parse(raw) as Record<string, string>
  }
  catch {
    throw new SourceMappingError(`Overture schema_versions metadata is not JSON: ${raw.slice(0, 200)}`)
  }
  const version = versions['overture-schema-system'] ?? versions['overture-schema']
  if (!version)
    throw new SourceMappingError(`Overture schema_versions names no schema version: ${raw.slice(0, 200)}`)
  const major = Number.parseInt(version, 10)
  if (!OVERTURE_SUPPORTED_SCHEMA_MAJORS.includes(major))
    throw new SourceMappingError(`Overture schema version ${version} is not supported by the overture-addresses mapping (supported majors: ${OVERTURE_SUPPORTED_SCHEMA_MAJORS.join(', ')})`)
  return version
}

export const SOURCE_MAPPINGS: Readonly<Record<string, SourceMapping>> = {
  'overture-addresses': {
    name: 'overture-addresses',
    providers: ['overture'],
    input: overtureAddressesPath,
    s3: true,
    inputColumns: {
      id: 'VARCHAR',
      country: 'VARCHAR',
      street: 'VARCHAR',
      number: 'VARCHAR',
      unit: 'VARCHAR',
      postcode: 'VARCHAR',
      postal_city: 'VARCHAR',
      address_levels: 'STRUCT',
      sources: 'STRUCT',
      bbox: 'STRUCT',
    },
    sourceSlugs: country => OVERTURE_DATASETS[country.toUpperCase()] ?? [],
    checkSchemaVersion: checkOvertureSchemaVersion,
  },
}

/** The mapping that stages a provider's sources. */
export function mappingForProvider(provider: string): SourceMapping {
  const mapping = Object.values(SOURCE_MAPPINGS).find(m => m.providers.includes(provider))
  if (!mapping)
    throw new SourceMappingError(`No staging mapping for provider ${provider}; add one in app/Data/sources/`)
  return mapping
}

export function mappingSqlPath(name: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name))
    throw new SourceMappingError(`Bad mapping name: ${name}`)
  return join(import.meta.dir, `${name}.sql`)
}

/** Reads a mapping's SQL file. */
export function readMappingSql(name: string): string {
  return readFileSync(mappingSqlPath(name), 'utf8')
}
