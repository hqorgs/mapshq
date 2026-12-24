/**
 * Example queries for a country's coverage page (#128): golden queries
 * (tests/golden, #59) that the live release answers with the expected result
 * first. Each is run through the pipeline when the page is first built for a
 * release, so the page never offers a query that does not work today; a
 * country whose golden rows all miss, or that has none, shows no examples.
 */
import type { GoldenRow, GoldenSearch } from '../Search/golden'
import { log } from '@stacksjs/logging'
import { rankOf } from '../Search/golden'
import { goldenRowsFor, localSearch } from '../Search/goldenSearch'
import { activeRelease } from '../Search/runtime'

/** Examples shown per country. */
export const MAX_EXAMPLES = 5
/** Golden rows tried per country before giving up on more examples. */
const MAX_TRIED = 20

export interface CoverageExample {
  /** What to type. */
  q: string
  /** The first result it gives, as `text` reads. */
  result: string
}

const cache = new Map<string, Promise<CoverageExample[]>>()

/** Up to `MAX_EXAMPLES` queries that work for `country` on the live release. */
export function countryExamples(country: string, search?: GoldenSearch, rows?: readonly GoldenRow[]): Promise<CoverageExample[]> {
  const release = activeRelease()?.id
  if (!release)
    return Promise.resolve([])
  const key = `${release}|${country.toUpperCase()}`
  let value = cache.get(key)
  if (!value) {
    value = findExamples(rows ?? goldenRowsFor(country), search).catch((error) => {
      log.error(`[coverage] example queries for ${country} failed`, error)
      cache.delete(key)
      return []
    })
    // Only the live release's examples are worth keeping.
    for (const k of cache.keys()) {
      if (!k.startsWith(`${release}|`))
        cache.delete(k)
    }
    cache.set(key, value)
  }
  return value
}

/** Forget every country's examples (tests). */
export function clearCountryExamples(): void {
  cache.clear()
}

async function findExamples(rows: readonly GoldenRow[], search?: GoldenSearch): Promise<CoverageExample[]> {
  if (rows.length === 0)
    return []
  const run = search ?? await localSearch()
  const out: CoverageExample[] = []
  // A row that needs a proximity point, a country filter or a result type works
  // only for a caller who sends them; the page offers what works typed on its own.
  const plain = rows.filter(r => !r.proximity && !r.countries?.length && !r.types?.length)
  for (const row of plain.slice(0, MAX_TRIED)) {
    const hits = await run({ q: row.q })
    if (rankOf(hits, row) === 1)
      out.push({ q: row.q, result: hits[0]!.text })
    if (out.length >= MAX_EXAMPLES)
      break
  }
  return out
}
