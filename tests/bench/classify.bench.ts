/**
 * Micro-benchmark for the query tokenizer and classifier (#47).
 *
 * `bun run tests/bench/classify.bench.ts` prints the mean time per query
 * over every classifier fixture. `tests/unit/search/classify-bench.test.ts`
 * enforces `CLASSIFY_BUDGET_MS` on every CI run.
 */

import { classify } from '../../app/Search/Query/classify'
import { tokenize } from '../../app/Search/Query/tokenize'
import { profileFor } from '../../app/Search/profiles'

/** Mean tokenize plus classify time per query must stay under this, in milliseconds. */
export const CLASSIFY_BUDGET_MS = 0.1

const FIXTURES = new URL('../fixtures/classify/', import.meta.url)

export async function loadQueries(): Promise<Array<{ country: string, q: string }>> {
  const queries: Array<{ country: string, q: string }> = []
  const glob = new Bun.Glob('*.jsonl')
  for await (const file of glob.scan(FIXTURES.pathname)) {
    const country = file.replace('.jsonl', '').toUpperCase()
    const text = await Bun.file(new URL(file, FIXTURES)).text()
    for (const line of text.split('\n').filter(Boolean))
      queries.push({ country, q: (JSON.parse(line) as { q: string }).q })
  }
  return queries
}

/**
 * Mean milliseconds per query over `rounds` passes through every fixture
 * query, after a warm-up. The best of five batches is reported so a noisy
 * neighbour on a shared CI runner does not fail the build.
 */
export async function measureClassify(rounds = 200): Promise<{ msPerQuery: number, queries: number }> {
  const queries = (await loadQueries()).map(({ country, q }) => ({ q, profile: profileFor(country)! }))
  const pass = (): void => {
    for (const { q, profile } of queries)
      classify(tokenize(q), profile)
  }
  for (let i = 0; i < 100; i++)
    pass()
  let best = Number.POSITIVE_INFINITY
  for (let batch = 0; batch < 5; batch++) {
    const start = Bun.nanoseconds()
    for (let i = 0; i < rounds; i++)
      pass()
    best = Math.min(best, (Bun.nanoseconds() - start) / 1e6 / (rounds * queries.length))
  }
  return { msPerQuery: best, queries: queries.length }
}

if (import.meta.main) {
  const { msPerQuery, queries } = await measureClassify()
  console.log(`classify: ${(msPerQuery * 1000).toFixed(2)} µs per query over ${queries} fixture queries (budget ${CLASSIFY_BUDGET_MS * 1000} µs)`)
  if (msPerQuery > CLASSIFY_BUDGET_MS)
    process.exit(1)
}
