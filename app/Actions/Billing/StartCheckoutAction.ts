import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { billingActor, startCheckout } from '../../Billing/subscriptions'

/**
 * Start a hosted Stripe checkout that subscribes the current team to a paid
 * plan (#77). `plan` is a price of a paid plan (`mapshq_pro_monthly`). The
 * answer is the checkout's URL; the subscription exists once it is paid and
 * Stripe's webhook arrives (#78). 409 when the team already has a paid plan.
 */
export default new Action({
  name: 'StartCheckoutAction',
  description: 'Start a Stripe checkout for a paid plan',
  method: 'POST',

  validations: {
    plan: {
      rule: schema.string().required().max(100),
      message: 'The plan price to subscribe to is required.',
    },
  },

  async handle(request) {
    const actor = await billingActor(request as unknown as TeamAuthRequest)
    const session = await startCheckout(actor, request.get('plan'), request.headers.get('Idempotency-Key'))
    return response.json({ data: { id: session.id, url: session.url, expires_at: session.expiresAt?.toISOString() ?? null } }, { status: 201 })
  },
})
