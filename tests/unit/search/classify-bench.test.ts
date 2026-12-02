import { expect, it } from 'bun:test'
import { CLASSIFY_BUDGET_MS, measureClassify } from '../../bench/classify.bench'

it('classifies a query in under the committed budget', async () => {
  const { msPerQuery, queries } = await measureClassify(100)
  expect(queries).toBeGreaterThan(0)
  expect(msPerQuery).toBeLessThan(CLASSIFY_BUDGET_MS)
})
