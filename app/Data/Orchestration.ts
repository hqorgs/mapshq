/**
 * Build orchestration (#37): which countries a build covers, which source
 * releases it pins, and which countries still have work to do.
 *
 * `buddy maps:build` turns this into a queue batch: one `BuildCountryJob`
 * per country (stage, conflate, cluster, postcodes, Tier 2 store), with
 * failures allowed so one country cannot stop the others, and
 * `AssembleReleaseJob` as the batch's persistent `finally` handler. That job
 * assembles the release directory once every country is done and hands it
 * to the release gate (#40). A rerun with `--resume` skips every country
 * whose steps are all done.
 */

import type { BuildSteps } from './BuildProgress'
import { db } from '@stacksjs/database'
import { INGESTED_STATUSES } from '../Jobs/StageSourceJob'
import DataSource from '../Models/DataSource'
import SourceRelease from '../Models/SourceRelease'
import { buildConfig } from './BuildProgress'
import { mappingForSource, SOURCE_MAPPINGS } from './sources'
import { OPENADDRESSES_VERSION } from './sources/openaddresses'

/** A country's steps in `IndexBuild.steps`, in the order `BuildCountryJob` runs them. */
export const COUNTRY_STEPS = ['staging', 'conflating', 'localities', 'clustering', 'postcodes', 'ranges', 'businesses', 'addresses'] as const
export type CountryStep = typeof COUNTRY_STEPS[number]

/** A build that must not start: every reason, so one run shows them all. */
export class BuildRefused extends Error {
  constructor(readonly problems: string[]) {
    super(`Build refused:\n- ${problems.join('\n- ')}`)
    this.name = 'BuildRefused'
  }
}

type Source = ReturnType<typeof DataSource.all>[number]

const ingested = (status: unknown): boolean => (INGESTED_STATUSES as readonly string[]).includes(String(status))

/** The staging mapping of a source, or undefined when no mapping reads it yet. */
function mappingOf(source: Source): string | undefined {
  return mappingForSource({ slug: String(source.slug), provider: String(source.provider) })?.name
}

/**
 * Source tiers a build stages: address points, and street sources for streets
 * without them (OS Open Names in Great Britain, #26; Bavaria's survey, #25).
 */
export const STAGED_TIERS: readonly string[] = ['address', 'street']

/** The address and street sources of `country` some staging mapping reads, approved or not. */
function addressSources(sources: readonly Source[], country: string): Source[] {
  return sources.filter(s => s.country === country && STAGED_TIERS.includes(String(s.tier ?? 'address')) && mappingOf(s) !== undefined)
}

/** The release each staging mapping is pinned to. */
export function stagingVersions(overture: string = buildConfig().overtureRelease): Record<string, string> {
  return { 'overture-addresses': overture, 'business-streets': overture, 'os-open-names': buildConfig().osOpenNamesVersion, 'us-nad': buildConfig().usNadVersion, 'us-cities': buildConfig().usCitiesVersion, 'ca-cities': buildConfig().caCitiesVersion, 'ni-streets': buildConfig().niStreetsVersion, 'ie-valuation': buildConfig().irishValuationVersion, 'eu-cities': buildConfig().euCitiesVersion, 'de-by-streets': buildConfig().bavariaStreetsVersion, 'openaddresses': OPENADDRESSES_VERSION }
}

/** Countries of `candidates` that have at least one approved or conditional address or street source, in order. */
export function buildableCountries(candidates: readonly string[], sources: readonly Source[] = DataSource.all()): string[] {
  return candidates.filter(c => addressSources(sources, c).some(s => ingested(s.status)))
}

/**
 * The countries that take longest, longest first: the ones with the most
 * addresses. The United States alone hold two in five.
 */
const LONGEST = ['US', 'IT', 'FR', 'DE', 'CA', 'ES', 'MX', 'NL', 'PL', 'BE']

/** `countries` in the order to build them: started last, a long one would keep a single worker busy after the others are done (#369). */
export function longestFirst(countries: readonly string[]): string[] {
  const place = (country: string): number => LONGEST.includes(country) ? LONGEST.indexOf(country) : LONGEST.length
  return [...countries].sort((a, b) => place(a) - place(b))
}

/** One staging run of a build: a mapping over one country, from one pinned source release. */
export interface PinnedStage {
  country: string
  mapping: string
  /** The release `StageSourceJob` reads; the mapping's other sources of the country share its file. */
  sourceReleaseId: number
}

/**
 * Pins the source releases of `countries` at their mapping's version and
 * returns one staging run per country and mapping. Refuses the whole build,
 * before any release row is written, when a country has no approved or
 * conditional address source: a blocked source is never staged, and a
 * country that silently drops out of a release would read as a regression
 * only after the work was done.
 */
export async function pinSources(countries: readonly string[], versions: Readonly<Record<string, string>>): Promise<{ stages: PinnedStage[], releaseIds: number[] }> {
  const sources = DataSource.all()
  const problems: string[] = []
  const plan: Array<{ country: string, mapping: string, sources: Source[] }> = []
  for (const country of countries) {
    const candidates = addressSources(sources, country)
    const usable = candidates.filter(s => ingested(s.status))
    if (!usable.length) {
      const blocked = candidates.map(s => `${s.slug} is ${s.status}`)
      problems.push(blocked.length
        ? `${country}: no approved or conditional address or street source (${blocked.join(', ')})`
        : `${country}: no address or street source in DataSource (run the DataSource seeder, or add the country's source)`)
      continue
    }
    const byMapping = new Map<string, Source[]>()
    for (const s of usable) {
      const mapping = mappingOf(s)!
      byMapping.set(mapping, [...byMapping.get(mapping) ?? [], s])
    }
    for (const [mapping, list] of byMapping) {
      if (!versions[mapping])
        problems.push(`${country}: no release version for the ${mapping} mapping`)
      else
        plan.push({ country, mapping, sources: list })
    }
  }
  if (problems.length)
    throw new BuildRefused(problems)

  const stages: PinnedStage[] = []
  const releaseIds: number[] = []
  for (const { country, mapping, sources: list } of plan) {
    const version = versions[mapping]!
    const ids: number[] = []
    for (const source of list) {
      const existing = SourceRelease.where('data_source_id', source.id).where('version', version).first()
      const release = existing ?? await SourceRelease.create({ dataSourceId: source.id, version, url: SOURCE_MAPPINGS[mapping]!.input(version), fetchedAt: new Date().toISOString() })
      ids.push(release.id as number)
    }
    releaseIds.push(...ids)
    stages.push({ country, mapping, sourceReleaseId: ids[0]! })
  }
  return { stages, releaseIds }
}

/**
 * Records the pinned releases on the build (`index_build_source_releases`).
 * The ORM has no `attach` for many-to-many relations yet (stacksjs/stacks#3649),
 * so the pivot rows go through the query builder; a release already attached
 * is left as it is.
 */
export async function attachSourceReleases(buildId: number, releaseIds: readonly number[]): Promise<void> {
  if (!releaseIds.length)
    return
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19)
  // The pivot's unique index on (index_build_id, source_release_id) makes this idempotent.
  await db.insertOrIgnore('index_build_source_releases', [...new Set(releaseIds)].map(id => ({ index_build_id: buildId, source_release_id: id, created_at: now, updated_at: now })))
}

/** Whether every step of `country` is done. */
export function countryDone(steps: BuildSteps, country: string): boolean {
  const s = steps[country]
  return !!s && COUNTRY_STEPS.every(step => s[step] === 'done')
}

/** The countries of `countries` with a step still to run. */
export function pendingCountries(steps: BuildSteps, countries: readonly string[]): string[] {
  return countries.filter(c => !countryDone(steps, c))
}

/** One line per unfinished country: the first step that is not done and its state. */
export function unfinishedSummary(steps: BuildSteps, countries: readonly string[]): string[] {
  return pendingCountries(steps, countries).map((country) => {
    const s = steps[country] ?? {}
    const step = COUNTRY_STEPS.find(k => s[k] !== 'done')!
    return `${country} at ${step} (${s[step] ?? 'not started'})`
  })
}

/** Upper-case, de-duplicated, validated ISO alpha-2 codes from a comma-separated list. */
export function parseCountries(raw: string): string[] {
  const codes = [...new Set(raw.split(',').map(c => c.trim().toUpperCase()).filter(Boolean))]
  const bad = codes.filter(c => !/^[A-Z]{2}$/.test(c))
  if (bad.length)
    throw new BuildRefused([`not ISO 3166-1 alpha-2 codes: ${bad.join(', ')}`])
  return codes
}
