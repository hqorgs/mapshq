import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { billingActor, cancelSubscription } from '../../Billing/subscriptions'

/**
 * Stop the current team's subscription renewing (#77): the plan lasts until
 * the period ends, then the team is on Free. ResumeSubscriptionAction undoes it.
 */
export default new Action({
  name: 'CancelSubscriptionAction',
  description: 'Cancel the team\'s subscription at the end of the period',
  method: 'POST',

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    const { endsAt } = await cancelSubscription(actor)
    return response.json({ data: { ends_at: endsAt } })
  },
})
