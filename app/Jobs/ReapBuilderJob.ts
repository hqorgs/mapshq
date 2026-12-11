import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { reapRemoteBuilds } from '../Data/RemoteBuild'
import PublishReleaseJob from './PublishReleaseJob'

/**
 * Every ten minutes, from app/Scheduler.ts (#38): end builder runs that are
 * over (finished, silent past `silenceMinutes`, or older than `maxAgeHours`),
 * remove what they leaked, and mirror each outcome onto its build row with a
 * report to ops. A release that passed its gate and reached the bucket is
 * published here when `refresh.publish` is `auto`.
 */
export default new Job({
  name: 'ReapBuilderJob',
  description: 'Reap builder machines and record each index build run\'s outcome',
  queue: 'default',
  tries: 1,
  timeout: 110,

  async handle() {
    const report = await reapRemoteBuilds(async (release) => {
      log.info(`[job] ReapBuilderJob: ${release} passed its gate on the builder; queueing its publish`)
      await PublishReleaseJob.dispatch({ release })
    })
    if (report.terminated.length || report.reported.length || report.deletedSecurityGroups.length || report.deletedKeyPairs.length)
      log.info(`[job] ReapBuilderJob: terminated ${report.terminated.map(t => `${t.instanceId} (${t.reason})`).join(', ') || 'nothing'}; reported ${report.reported.map(r => `${r.runId} ${r.outcome}`).join(', ') || 'nothing'}; removed ${report.deletedSecurityGroups.length} security groups and ${report.deletedKeyPairs.length} key pairs`)
    return report
  },
})
