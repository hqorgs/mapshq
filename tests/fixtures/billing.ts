import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { resetRateLimiters } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { dailyCounter, flushUsage, resetUsageMeters, usageCounter } from '../../app/Billing/meter'
import { clearUsageCache } from '../../app/Billing/usage'
import { streetIndex } from '../../app/Search/engine'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../app/Search/runtime'
import { sampleDocuments, sampleStore } from './sample'

/**
 * A clean slate for a billing suite (#75, #80, #83), in a test process that
 * other files share. The counters' timers are stopped (the suite decides
 * when to write); what an earlier file left buffered is written to its own
 * database before the reset empties it; and every count kept in memory -
 * counters, quota leases, rate-limit buckets and limits, cached reports - is forgotten,
 * because team and key ids start again after the reset and would otherwise
 * inherit another file's numbers. Search answers from the sample release.
 */
export async function freshBillingState(release: string): Promise<void> {
  usageCounter.stop()
  dailyCounter.stop()
  await flushUsage()
  await refreshDatabase()
  resetUsageMeters()
  resetRateLimiters()
  resetThrottle()
  clearUsageCache()
  const index = streetIndex()
  if (!(index instanceof MemoryStreetIndex))
    throw new Error('feature tests run on the memory engine')
  if (!(await index.stats()).activeRelease) {
    await index.createRelease(release)
    await index.import(release, sampleDocuments())
    await index.activate(release)
  }
  setAddressStore(sampleStore())
}
