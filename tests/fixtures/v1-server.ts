/**
 * One MapsHQ API process for `limits-two-processes.test.ts` (#74): the app,
 * booted by the project's preload as the server is, on the test run's
 * database (inherited through the environment), its cache on the Redis the
 * test names, serving on a free port it prints. Two of these must share every
 * key's budget and every team's monthly allowance (`MAPSHQ_FREE_REQUESTS`
 * shrinks Free's).
 */
import process from 'node:process'
import { config, overridesReady } from '@stacksjs/config'
import { resetRateLimiters, resetSharedRateLimitStorage, serverResponse } from '@stacksjs/router'
import { streetIndex } from '../../app/Search/engine'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../app/Search/runtime'
import { sampleDocuments, sampleStore } from './sample'

const url = process.env.MAPSHQ_LIMITS_REDIS_URL
const prefix = process.env.MAPSHQ_LIMITS_PREFIX
if (!url || !prefix)
  throw new Error('MAPSHQ_LIMITS_REDIS_URL and MAPSHQ_LIMITS_PREFIX are required')

// The app's config loads in the background; let it land so it cannot replace these.
await overridesReady
const cache = config.cache as { driver?: string, prefix?: string, drivers: { redis?: { url?: string } } }
cache.driver = 'redis'
cache.prefix = prefix
cache.drivers.redis = { ...cache.drivers.redis, url }
resetSharedRateLimitStorage()
resetRateLimiters()

// A small Free allowance, so a test can spend it (#80).
const freeRequests = process.env.MAPSHQ_FREE_REQUESTS
if (freeRequests) {
  const free = (config.saas as unknown as { plans: Array<{ key: string, limits: Record<string, number | null> }> }).plans.find(plan => plan.key === 'free')!
  free.limits.requests = Number(freeRequests)
}

// The sample release, so search answers instead of 503.
const index = streetIndex()
if (index instanceof MemoryStreetIndex && !(await index.stats()).activeRelease) {
  await index.createRelease('two-process-sample')
  await index.import('two-process-sample', sampleDocuments())
  await index.activate('two-process-sample')
}
setAddressStore(sampleStore())

const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: request => serverResponse(request as never) as Promise<Response> })
console.log(`PORT ${server.port}`)
