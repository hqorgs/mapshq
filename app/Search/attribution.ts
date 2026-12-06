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

/**
 * The dates a source release gives its credit line (ADR 0003): the release
 * version it came from, the publisher's last update, and when it was fetched.
 * Recorded per release by the build (`release.json`, app/Search/release.ts).
 */
export interface SourceDates {
  version?: string
  /** ISO date or timestamp of the publisher's last update. */
  updated?: string
  /** ISO date or timestamp of the download. */
  downloaded?: string
}

const isoDay = (v: string | undefined): string | undefined => /^\d{4}-\d{2}-\d{2}/.exec(v ?? '')?.[0]

/**
 * Fill a credit line's `{year}`, `{updated}` and `{downloaded}` from the
 * release's dates. A date the release does not record falls back to the
 * source version's date, then to `n.d.`: a raw placeholder is never shown.
 */
export function fillCredit(text: string, dates: SourceDates = {}): string {
  if (!text.includes('{'))
    return text
  const versionDay = isoDay(dates.version)
  const updated = isoDay(dates.updated) ?? versionDay
  const downloaded = isoDay(dates.downloaded) ?? versionDay
  const values: Record<string, string | undefined> = { updated, downloaded, year: (updated ?? downloaded)?.slice(0, 4) }
  return text.replace(/\{(year|updated|downloaded)\}/g, (_, name: string) => values[name] ?? 'n.d.')
}

const creditOf = (s: SourceCredit, dates?: ReadonlyMap<string, SourceDates>): string =>
  fillCredit((s.attributionText?.trim() || s.name).trim(), dates?.get(s.slug))

/** One line for a response: the distinct credits of these sources, sorted, joined with `; `. Unknown slugs are skipped. */
export function creditLine(slugs: Iterable<string>, credits: ReadonlyMap<string, SourceCredit>, dates?: ReadonlyMap<string, SourceDates>): string {
  let firstSlug: string | undefined
  let firstLine: string | undefined
  let seenSlugs: Set<string> | undefined
  let lines: Set<string> | undefined

  for (const slug of slugs) {
    if (slug === firstSlug)
      continue
    if (seenSlugs) {
      if (seenSlugs.has(slug))
        continue
      seenSlugs.add(slug)
    }
    else if (firstSlug !== undefined) {
      seenSlugs = new Set([firstSlug, slug])
    }
    else {
      firstSlug = slug
    }

    const s = credits.get(slug)
    if (!s)
      continue
    const line = creditOf(s, dates)
    if (lines) {
      lines.add(line)
    }
    else if (firstLine === undefined) {
      firstLine = line
    }
    else if (line !== firstLine) {
      lines = new Set([firstLine, line])
    }
  }

  if (lines)
    return [...lines].sort((a, b) => a.localeCompare(b)).join('; ')
  return firstLine ?? ''
}

/** The `/v1/attribution` body: sources grouped by country, optionally limited to some countries and to those in the active release. */
export function groupByCountry(credits: Iterable<SourceCredit>, options: { countries?: readonly string[], present?: ReadonlySet<string>, dates?: ReadonlyMap<string, SourceDates> } = {}): CountryAttribution[] {
  const byCountry = new Map<string, CountryAttribution>()
  for (const s of credits) {
    const country = s.country.toUpperCase()
    if (options.countries && !options.countries.includes(country))
      continue
    if (options.present && !options.present.has(s.slug))
      continue
    const entry = byCountry.get(country) ?? { country, sources: [] }
    entry.sources.push({ slug: s.slug, name: s.name, license: s.licenseSpdx ?? s.licenseName ?? null, licenseUrl: s.licenseUrl ?? null, credit: creditOf(s, options.dates) })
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
