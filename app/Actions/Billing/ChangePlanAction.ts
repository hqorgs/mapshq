import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { billingActor, changePlan } from '../../Billing/subscriptions'

/**
 * Move the current team to another paid plan price (#77). A price that costs
 * more applies now, prorated; one that costs less applies at the end of the
 * period. Asking for the current price takes back a scheduled downgrade.
 */
export default new Action({
  name: 'ChangePlanAction',
  description: 'Change the team\'s paid plan',
  method: 'POST',

  validations: {
    plan: {
      rule: schema.string().required().max(100),
      message: 'The plan price to move to is required.',
    },
  },

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    const change = await changePlan(actor, request.get('plan'), request.headers.get('Idempotency-Key'))
    return response.json({ data: { plan: change.pricingKey, at: change.at, effective_at: change.effectiveAt.toISOString(), ...(change.cancelledPending ? { cancelled_pending: true } : {}) } })
  },
})
