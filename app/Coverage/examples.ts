/**
 * Example queries for a country's coverage page (#128): golden queries
 * (tests/golden, #59) that the live release answers with the expected result
 * first. Each is run through the pipeline when the page is first built for a
 * release, so the page never offers a query that does not work today; a
 * country whose golden rows all miss, or that has none, shows no examples.
 * The server's processes share what one of them found, for a day: each asking
 * again, after every deploy, held the first visitors up for seconds.
 */
import type { GoldenRow, GoldenSearch } from '../Search/golden'
import { cache as shared } from '@stacksjs/cache'
import { log } from '@stacksjs/logging'
import { rankOf } from '../Search/golden'
import { goldenRowsFor, localSearch } from '../Search/goldenSearch'
import { activeRelease } from '../Search/runtime'

/** Examples shown per country. */
export const MAX_EXAMPLES = 5
/** Golden rows tried per country before giving up on more examples. */
const MAX_TRIED = 20
/** How long a release's examples are shared. */
const SHARED_SECONDS = 24 * 60 * 60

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
    value = (rows ? findExamples(rows, search) : sharedExamples(key, country, search)).catch((error) => {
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

/** The examples another process found for this release, before the last deploy too, else found now. */
async function sharedExamples(key: string, country: string, search?: GoldenSearch): Promise<CoverageExample[]> {
  const name = `coverage:examples:${key}`
  try {
    const known = await shared.get<string>(name)
    if (known)
      return JSON.parse(known) as CoverageExample[]
  }
  catch (error) {
    log.warn(`[coverage] shared examples for ${country} could not be read`, error)
  }
  const found = await findExamples(goldenRowsFor(country), search)
  // None may only mean that the engine is not up yet.
  if (found.length)
    await shared.set(name, JSON.stringify(found), SHARED_SECONDS).catch(error => log.warn(`[coverage] examples for ${country} could not be shared`, error))
  return found
}

async function findExamples(rows: readonly GoldenRow[], search?: GoldenSearch): Promise<CoverageExample[]> {
  if (rows.length === 0)
    return []
  const run = search ?? await localSearch()
  const out: CoverageExample[] = []
  // A row that needs a proximity point, a country filter or a result type works
  // only for a caller who sends them; the page offers what works typed on its own.
  const plain = rows.filter(r => !r.proximity && !r.countries?.length && !r.types?.length).slice(0, MAX_TRIED)
  // As many at once as are still wanted: mostly the first five, which all work.
  while (plain.length && out.length < MAX_EXAMPLES) {
    const asked = plain.splice(0, MAX_EXAMPLES - out.length)
    const answers = await Promise.all(asked.map(row => run({ q: row.q })))
    for (const [i, row] of asked.entries()) {
      if (rankOf(answers[i]!, row) === 1)
        out.push({ q: row.q, result: answers[i]![0]!.text })
    }
  }
  return out
}
