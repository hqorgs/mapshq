/**
 * Golden queries on disk, and the two ways to run them (#59): through the
 * pipeline in this process, or against a running API. `buddy maps:golden`,
 * `buddy maps:loadtest` and the coverage pages' example queries (#128) share
 * these, so a query the page calls working is the same check the suite makes.
 */
import type { GoldenHit, GoldenRow, GoldenSearch } from './golden'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { suggest } from './suggest'
import { suggestConfig, suggestDeps } from './runtime'

/**
 * `<cc>.jsonl` per country, sampled from real releases, plus `sample.jsonl`:
 * hand-written rows whose ids belong to the unit tests' in-memory fixture,
 * which only the unit tests read (`tests/unit/search/golden.test.ts`).
 */
export const GOLDEN_DIR = 'tests/golden'
/** Per-country recall the suite must not fall below (`judgeGolden`'s baseline). */
export const GOLDEN_BASELINE = join(GOLDEN_DIR, 'baseline.json')

export function readGoldenFile(file: string): GoldenRow[] {
  return readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l) as GoldenRow)
}

/**
 * The clean rows for `country` from its `<cc>.jsonl`, pinned rows first: what
 * the release gate, the publish canary and the coverage examples check a real
 * release against. Never `sample.jsonl`, whose fixture ids no real release has:
 * the gate failed Germany on them at 50% recall.
 */
export function goldenRowsFor(country: string, dir: string = config.mapshq.golden?.dir ?? GOLDEN_DIR): GoldenRow[] {
  if (!existsSync(dir))
    return []
  const code = country.toUpperCase()
  const rows = readdirSync(dir)
    .filter(f => /^[a-z]{2}\.jsonl$/.test(f))
    .sort()
    .flatMap(f => readGoldenFile(join(dir, f)))
    .filter(r => r.class === 'clean' && r.country?.toUpperCase() === code)
  const seen = new Set<string>()
  return rows
    .filter(r => !seen.has(r.q) && seen.add(r.q))
    .sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false))
}

/** Search through the pipeline in this process. */
export async function localSearch(): Promise<GoldenSearch> {
  const deps = await suggestDeps()
  const cfg = suggestConfig()
  return async ({ q, proximity, countries, types }) => {
    const { body } = await suggest({ q, params: { limit: 5, ...(proximity ? { proximity } : {}), ...(countries ? { countries } : {}), ...(types ? { types } : {}) } }, deps, cfg)
    return body.results.map(r => ({ id: (r as { id?: string }).id, text: r.text }) as GoldenHit)
  }
}

/** Search through a running API. */
export function httpSearch(baseUrl: string): GoldenSearch {
  return async ({ q, proximity, countries, types }) => {
    const url = new URL('/v1/suggest', baseUrl)
    url.searchParams.set('q', q)
    url.searchParams.set('limit', '5')
    if (proximity) url.searchParams.set('proximity', `${proximity.lat},${proximity.lng}`)
    if (countries) url.searchParams.set('countries', countries.join(','))
    if (types) url.searchParams.set('types', types.join(','))
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url.pathname}?q=${q}: HTTP ${res.status}`)
    const body = await res.json() as { results: Array<{ id?: string, text: string }> }
    return body.results.map(r => ({ id: r.id, text: r.text }))
  }
}
