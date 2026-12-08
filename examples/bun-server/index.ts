import { createClient } from '../../packages/sdk/src/index'

const key = process.env.MAPSHQ_KEY
if (!key) throw new Error('Set MAPSHQ_KEY before running this example')

const maps = createClient({ key, baseUrl: process.env.MAPSHQ_URL })
const session = maps.session()
const { results } = await session.suggest({ q: 'Main St', countries: ['US'] })
console.log('Suggestions:', results)
if (results[0]) {
  const retrieved = await session.retrieve(results[0].id)
  console.log('Retrieved:', retrieved.result)
}
