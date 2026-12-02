/**
 * Attribution (#44): the credit lines customers must show, built from the
 * `DataSource` registry (#18, docs/legal/data-licences.md).
 *
 * - `creditLine` gives one response-level string for the sources behind the
 *   returned results: each distinct credit once, in a stable order.
 * - `groupByCountry` gives the `/v1/attribution` body: sources per country
 *   with name, licence and credit line.
 *
 * Both are pure over `SourceCredit` rows; `loadSourceCredits` reads them from
 * the model once, and the API keeps them for the life of the release.
 */

import DataSource from '../Models/DataSource'

export interface SourceCredit {
  slug: string
  name: string
  country: string
  licenseSpdx?: string | null
  licenseName?: string | null
  licenseUrl?: string | null
  /** The text the licence asks to be shown; falls back to the source name. */
  attributionText?: string | null
}

export interface CountryAttribution {
  country: string
  sources: Array<{ slug: string, name: string, license: string | null, licenseUrl: string | null, credit: string }>
}

const creditOf = (s: SourceCredit): string => (s.attributionText?.trim() || s.name).trim()

/** One line for a response: the distinct credits of these sources, sorted, joined with `; `. Unknown slugs are skipped. */
export function creditLine(slugs: Iterable<string>, credits: ReadonlyMap<string, SourceCredit>): string {
  const lines = new Set<string>()
  for (const slug of slugs) {
    const s = credits.get(slug)
    if (s) lines.add(creditOf(s))
  }
  return [...lines].sort((a, b) => a.localeCompare(b)).join('; ')
}

/** The `/v1/attribution` body: sources grouped by country, optionally limited to some countries and to those in the active release. */
export function groupByCountry(credits: Iterable<SourceCredit>, options: { countries?: readonly string[], present?: ReadonlySet<string> } = {}): CountryAttribution[] {
  const byCountry = new Map<string, CountryAttribution>()
  for (const s of credits) {
    const country = s.country.toUpperCase()
    if (options.countries && !options.countries.includes(country))
      continue
    if (options.present && !options.present.has(s.slug))
      continue
    const entry = byCountry.get(country) ?? { country, sources: [] }
    entry.sources.push({ slug: s.slug, name: s.name, license: s.licenseSpdx ?? s.licenseName ?? null, licenseUrl: s.licenseUrl ?? null, credit: creditOf(s) })
    byCountry.set(country, entry)
  }
  const out = [...byCountry.values()].sort((a, b) => a.country.localeCompare(b.country))
  for (const c of out) c.sources.sort((a, b) => a.slug.localeCompare(b.slug))
  return out
}

/**
 * Every usable source's credit, keyed by slug. Blocked sources are never in
 * a release, so they are left out; which of the rest a release actually
 * uses comes from its manifest (`present`).
 */
export async function loadSourceCredits(): Promise<Map<string, SourceCredit>> {
  const rows = await DataSource.where('status', '!=', 'blocked').get()
  const map = new Map<string, SourceCredit>()
  for (const row of rows as unknown as SourceCredit[]) map.set(row.slug, row)
  return map
}
