import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { billingActor, resumeSubscription } from '../../Billing/subscriptions'

/** Undo a cancellation before the period ends (#77): the subscription renews again. */
export default new Action({
  name: 'ResumeSubscriptionAction',
  description: 'Resume a subscription cancelled at the end of the period',
  method: 'POST',

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    await resumeSubscription(actor)
    return response.json({ data: { resumed: true } })
  },
})
