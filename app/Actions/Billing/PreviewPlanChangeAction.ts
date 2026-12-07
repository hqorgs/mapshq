import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { billingActor, previewChange } from '../../Billing/subscriptions'

/**
 * What moving the current team to another paid plan price would come to
 * (#123), before it is made: whether it applies now or at the period's end,
 * the prorations it adds to the next invoice and that invoice's total, all
 * from Stripe's preview. Nothing changes; the billing page shows this and asks
 * before calling `POST /api/billing/plan`.
 */
export default new Action({
  name: 'PreviewPlanChangeAction',
  description: 'Preview a change of the team\'s paid plan',
  method: 'GET',

  validations: {
    plan: {
      rule: schema.string().required().max(100),
      message: 'The plan price to preview is required.',
    },
  },

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    return response.json({ data: await previewChange(actor, request.get('plan')) })
  },
})
