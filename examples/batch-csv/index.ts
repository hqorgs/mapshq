import { readFileSync } from 'node:fs'
import { createClient } from '../../packages/sdk/src/index'

const key = process.env.MAPSHQ_KEY
if (!key) throw new Error('Set MAPSHQ_KEY before running this example')

const csvPath = process.argv[2] ?? new URL('./sample.csv', import.meta.url).pathname
const rows = readFileSync(csvPath, 'utf8')
  .split(/\r?\n/)
  .slice(1)
  .filter(Boolean)
  .map(q => ({ q: q.trim() }))

const maps = createClient({ key, baseUrl: process.env.MAPSHQ_URL })
const job = await maps.batchCreate({ rows })
console.log('Submitted batch job:', job)
