import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { upcomingInvoice } from '../../Billing/invoices'
import { billingActor } from '../../Billing/subscriptions'

/** What the team's next invoice comes to so far, and with projected overage (#82). `data` is null on Free. */
export default new Action({
  name: 'UpcomingInvoiceAction',
  description: 'Preview the team\'s next invoice',
  method: 'GET',

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    return response.json({ data: await upcomingInvoice(actor) })
  },
})
