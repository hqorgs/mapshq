import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { sendUsageNotices } from '../Billing/notices'

/**
 * The usage-notice scan (#81, app/Billing/notices.ts), every five minutes
 * from app/Scheduler.ts. Safe to run in several places at once: each notice
 * is claimed before it is sent.
 */
export default new Job({
  name: 'SendUsageNoticesJob',
  description: 'Email teams that crossed a usage threshold this month',
  queue: 'default',
  tries: 1,
  timeout: 240,

  async handle() {
    const sent = await sendUsageNotices()
    if (sent.length > 0)
      log.info(`[job] SendUsageNoticesJob: ${sent.length} notice(s) sent`)
  },
})
