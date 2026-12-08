import { Job } from '@stacksjs/queue'
import { compareReview, compareReviewMail } from '../Compare/review'
import { sendToOps } from '../Data/BuildReport'

/**
 * Daily check of the comparison pages' competitor facts (#117): mails ops
 * (`MAPS_REFRESH_REPORT_EMAIL`) the day they fall due for their quarterly
 * re-verification, and weekly while they stay overdue.
 */
export default new Job({
  name: 'RemindCompareReviewJob',
  description: 'Remind ops to re-verify the comparison pages\' competitor facts (#117)',
  queue: 'default',
  tries: 1,
  async handle() {
    const review = compareReview()
    if (review.remind)
      await sendToOps(compareReviewMail(review))
    return { ageDays: review.ageDays, overdue: review.overdue, reminded: review.remind }
  },
})
