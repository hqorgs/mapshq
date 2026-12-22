import { readFileSync } from 'node:fs'
import process from 'node:process'
import { createClient } from '@mapshq/sdk'

const maps = createClient({ key: process.env.MAPSHQ_SECRET_KEY, baseUrl: process.env.MAPSHQ_URL })

const file = process.argv[2] ?? new URL('./sample.csv', import.meta.url).pathname
// Lines like `"Unter den Linden 1, 10117 Berlin",DE`, after a header
const rows = Array.from(readFileSync(file, 'utf8').matchAll(/^"(.+)",([A-Z]{2})\r?$/gm), ([, q, country]) => ({ q, country }))

let job = await maps.batchCreate({ rows })
while (job.status === 'queued' || job.status === 'running') {
  await new Promise(resolve => setTimeout(resolve, 2000))
  job = await maps.batchStatus(job.id)
  console.error(`${job.status}: ${job.processed} of ${job.rows}`)
}
if (job.status !== 'completed') throw new Error(`The batch ended ${job.status}`)

// One line of JSON per row
console.log(await maps.batchResults(job.id))
