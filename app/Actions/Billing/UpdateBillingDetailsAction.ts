import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { updateBillingDetails } from '../../Billing/account'
import { billingActor } from '../../Billing/subscriptions'

/** The company name, address and tax id on the team's invoices and used by Stripe Tax (#123). */
export default new Action({
  name: 'UpdateBillingDetailsAction',
  description: 'Update the team\'s billing details',
  method: 'PUT',

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    const details = await updateBillingDetails(actor, { name: request.get('name'), address: request.get('address'), tax_id: request.get('tax_id') })
    return response.json({ data: details })
  },
})
