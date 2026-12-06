import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { teamInvoices } from '../../Billing/invoices'
import { billingActor } from '../../Billing/subscriptions'

/** The team's invoices, newest first, with links to Stripe's hosted page and PDF (#82). */
export default new Action({
  name: 'ListInvoicesAction',
  description: 'List the team\'s invoices',
  method: 'GET',

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    const page = await teamInvoices(actor, { limit: request.get('limit'), startingAfter: request.get('starting_after') })
    return response.json(page)
  },
})
