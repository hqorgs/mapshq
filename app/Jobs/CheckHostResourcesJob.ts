import { Job } from '@stacksjs/queue'
import { checkHostResources } from '../Ops/hostResources'

/**
 * Host memory above 90% and the root and data volumes above 80% (#96),
 * mailed to ops and reported to BugHQ when crossed and when recovered.
 */
export default new Job({
  name: 'CheckHostResourcesJob',
  description: 'Check host memory and disk against their thresholds and alert on a crossing (#96)',
  queue: 'default',
  tries: 1,
  timeout: 30,

  async handle(payload?: { memoryPercent?: number, disks?: Record<string, number> }) {
    const thresholds = payload?.memoryPercent !== undefined || payload?.disks
      ? { memoryPercent: payload.memoryPercent ?? 90, disks: payload.disks ?? { '/': 80, '/data': 80 } }
      : undefined
    const { readings, raised } = await checkHostResources({ thresholds })
    return { readings, raised: raised.map(alert => alert.title) }
  },
})
