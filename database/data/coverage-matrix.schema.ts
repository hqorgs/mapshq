import { schema } from '@stacksjs/validation'
import { PROVIDERS, SOURCE_STATUSES, SOURCE_TIERS } from '../../app/Models/DataSource'

/**
 * Schema for `coverage-matrix.json` (#11, docs/adr/0003-data-sources.md).
 *
 * The matrix is read by the source seeder (#20) and the public coverage page (#128). Source
 * fields mirror `DataSource` (app/Models/DataSource.ts) plus `licenceRow`, the S01..S53 id in
 * docs/legal/data-licences.md that decided the source's status.
 */

export const LEVELS = ['rooftop', 'street', 'place'] as const
export const GROUPS = ['north-america', 'europe-overture', 'europe-gap'] as const
export const TIERS = ['address', 'street', 'place', 'postcode', 'poi'] as const

export interface TierSources {
  /** Source slugs, in order of preference. Empty only when `notAvailable` says why. */
  sources: string[]
  notAvailable?: string
}

export interface CoverageRegion {
  code: string
  name: string
  address: TierSources
  /** Sources of streets without addresses, for a region that has one of its own (Bavaria, #25). */
  street?: TierSources
  expectedLevel: typeof LEVELS[number]
  note?: string
}

export interface CoverageCountry {
  code: string
  name: string
  group: typeof GROUPS[number]
  inOverture: boolean
  address: TierSources
  street: TierSources
  place: TierSources
  postcode: TierSources
  /** Points of interest (#145): the Overture places theme. */
  poi: TierSources
  /** Sources that exist for the country but are blocked in the licence review. Never ingested. */
  blockedSources: string[]
  expectedLevel: typeof LEVELS[number]
  /** What is true of the country whatever the live release has. */
  knownGaps: string[]
  /** What is true once the live release has all of `sources`; the coverage pages leave it out until then (#395). */
  sourceGaps?: Array<{ text: string, sources: string[] }>
  /** Plan ids of the issues that own the country's data (M22 to M30, and M145 for points of interest). */
  owners: string[]
  /** Licence ids and licence-review rows of every source the country uses (derived from the sources). */
  licences: string[]
  licenceRows: string[]
  /** Address and street-key counts from benchmark B0 (docs/benchmarks/b0.md). */
  b0?: { addresses: number, streetKeys: number, estimated: boolean }
  regions?: CoverageRegion[]
}

export interface CoverageSource {
  slug: string
  name: string
  country: string
  region?: string
  provider: typeof PROVIDERS[number]
  tier: typeof SOURCE_TIERS[number]
  licenceRow: string
  licenseSpdx?: string
  licenseName: string
  licenseUrl?: string
  attributionText: string
  shareAlike: boolean
  status: typeof SOURCE_STATUSES[number]
  notes?: string
}

export interface CoverageMatrix {
  version: number
  decision: string
  licenceReview: string
  overtureRelease: string
  reviewed: string
  creditPlaceholders: Record<string, string>
  countries: CoverageCountry[]
  sources: CoverageSource[]
}

const countryCode = () => schema.string().matches(/^[A-Z]{2}$/)
const tierShape = {
  sources: schema.array().each(schema.string().min(1)).required(),
  notAvailable: schema.string().min(1).optional(),
}
const tier = () => schema.object().shape(tierShape).required()

const regionShape = {
  code: schema.string().matches(/^[A-Z]{2}-[A-Z0-9]{1,3}$/).required(),
  name: schema.string().min(1).required(),
  address: tier(),
  street: schema.object().shape(tierShape).optional(),
  expectedLevel: schema.enum([...LEVELS]).required(),
  note: schema.string().optional(),
}

const countryShape = {
  code: countryCode().required(),
  name: schema.string().min(1).required(),
  group: schema.enum([...GROUPS]).required(),
  inOverture: schema.boolean().required(),
  address: tier(),
  street: tier(),
  place: tier(),
  postcode: tier(),
  poi: tier(),
  blockedSources: schema.array().each(schema.string()).required(),
  expectedLevel: schema.enum([...LEVELS]).required(),
  knownGaps: schema.array().each(schema.string().min(1)).required(),
  sourceGaps: schema.array().each(schema.object().shape({
    text: schema.string().min(1).required(),
    sources: schema.array().each(schema.string().min(1)).min(1).required(),
  })).optional(),
  owners: schema.array().each(schema.string().matches(/^M(2[2-9]|30|145)$/)).min(1).required(),
  licences: schema.array().each(schema.string().min(1)).required(),
  licenceRows: schema.array().each(schema.string().matches(/^S(0[1-9]|[1-5]\d|[67]\d|8[0-9])$/)).required(),
  b0: schema.object().shape({
    addresses: schema.number().min(0).required(),
    streetKeys: schema.number().min(0).required(),
    estimated: schema.boolean().required(),
  }).optional(),
  regions: schema.array().each(schema.object().shape(regionShape)).optional(),
}

const sourceShape = {
  slug: schema.string().matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100).required(),
  name: schema.string().min(1).max(255).required(),
  country: countryCode().required(),
  region: schema.string().max(100).optional(),
  provider: schema.enum([...PROVIDERS]).required(),
  tier: schema.enum([...SOURCE_TIERS]).required(),
  licenceRow: schema.string().matches(/^S(0[1-9]|[1-5]\d|[67]\d|8[0-9])$/).required(),
  licenseSpdx: schema.string().max(64).optional(),
  licenseName: schema.string().min(1).max(255).required(),
  licenseUrl: schema.string().max(500).optional(),
  attributionText: schema.string().max(1000).required(),
  shareAlike: schema.boolean().required(),
  status: schema.enum([...SOURCE_STATUSES]).required(),
  notes: schema.string().max(5000).optional(),
}

const matrixShape = {
  version: schema.number().min(1).required(),
  decision: schema.string().min(1).required(),
  licenceReview: schema.string().min(1).required(),
  overtureRelease: schema.string().min(1).required(),
  reviewed: schema.string().matches(/^\d{4}-\d{2}-\d{2}$/).required(),
  creditPlaceholders: schema.object().required(),
  countries: schema.array().min(1).required(),
  sources: schema.array().min(1).required(),
}

const matrixSchema = schema.object().shape(matrixShape).required()
const countrySchema = schema.object().shape(countryShape).required()
const sourceSchema = schema.object().shape(sourceShape).required()

function unknownKeys(value: unknown, shape: Record<string, unknown>, at: string): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return []
  return Object.keys(value).filter(key => !(key in shape)).map(key => `${at}.${key}: unknown field`)
}

function errorsOf(result: { valid: boolean, errors: Record<string, { message: string }[]> }, at: string): string[] {
  if (result.valid)
    return []
  return Object.entries(result.errors).flatMap(([field, list]) => list.map(error => `${at}.${field}: ${error.message}`))
}

/**
 * Validates a parsed matrix against the schema. Returns one message per problem; an empty list
 * means the document is valid. Items are validated one by one so a message names the row.
 */
export function validateCoverageMatrix(input: unknown): string[] {
  const problems = [...errorsOf(matrixSchema.validate(input as never) as never, 'matrix'), ...unknownKeys(input, matrixShape, 'matrix')]
  if (problems.length > 0)
    return problems
  const matrix = input as CoverageMatrix
  matrix.countries.forEach((country, i) => {
    const at = `countries[${i}:${(country as { code?: string }).code ?? '?'}]`
    problems.push(...errorsOf(countrySchema.validate(country as never) as never, at), ...unknownKeys(country, countryShape, at))
    for (const name of TIERS) problems.push(...unknownKeys(country[name], tierShape, `${at}.${name}`))
    country.regions?.forEach((region, r) => problems.push(...unknownKeys(region, regionShape, `${at}.regions[${r}]`)))
  })
  matrix.sources.forEach((source, i) => {
    const at = `sources[${i}:${(source as { slug?: string }).slug ?? '?'}]`
    problems.push(...errorsOf(sourceSchema.validate(source as never) as never, at), ...unknownKeys(source, sourceShape, at))
  })
  return problems
}
