import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { billingActor, billingPortal } from '../../Billing/subscriptions'

/**
 * A one-time link into the Stripe customer portal for the current team (#77):
 * payment methods, billing details, tax ids and invoices.
 */
export default new Action({
  name: 'OpenBillingPortalAction',
  description: 'Open the Stripe customer portal for the team',
  method: 'POST',

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    return response.json({ data: await billingPortal(actor) })
  },
})
