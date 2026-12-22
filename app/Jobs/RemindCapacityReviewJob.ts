import { Job } from '@stacksjs/queue'
import { sendToOps } from '../Data/BuildReport'
import { capacityReviewMail, readCapacity } from '../Support/capacityReview'

/**
 * The quarterly capacity and cost review (#98): mails ops
 * (`MAPS_REFRESH_REPORT_EMAIL`) what this box uses against the scaling
 * triggers, with what to check. The alerts watch for trouble in between.
 */
export default new Job({
  name: 'RemindCapacityReviewJob',
  description: 'Mail ops the quarterly capacity and cost review (#98)',
  queue: 'default',
  tries: 1,
  async handle() {
    const mail = capacityReviewMail(await readCapacity())
    return { sent: await sendToOps(mail), ...mail.data }
  },
})
