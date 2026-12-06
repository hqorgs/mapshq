import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { billingAccount } from '../../Billing/account'
import { billingActor } from '../../Billing/subscriptions'

/** Renewal date, payment method, a failed payment and the billing details, as Stripe has them (#123). */
export default new Action({
  name: 'BillingAccountAction',
  description: 'Show the team\'s subscription period, payment method and billing details',
  method: 'GET',

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    return response.json({ data: await billingAccount(actor) })
  },
})
