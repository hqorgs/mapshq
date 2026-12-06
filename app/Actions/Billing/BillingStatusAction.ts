import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { billingActor, billingStatus } from '../../Billing/subscriptions'

/** The current team's plan, subscription state and any scheduled plan change (#77). */
export default new Action({
  name: 'BillingStatusAction',
  description: 'Show the team\'s plan and subscription',
  method: 'GET',

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    const status = await billingStatus(actor.teamId)
    return response.json({
      data: {
        plan: status.plan,
        status: status.status,
        price: status.pricingKey,
        ends_at: status.endsAt,
        pending_change: status.pendingChange ? { price: status.pendingChange.pricingKey, at: status.pendingChange.at.toISOString() } : null,
        prices: status.prices,
      },
    })
  },
})
