import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { findWebhookDelivery, redeliverWebhook } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'
import { requireTeamId } from '../../Support/projects'
import { findTeamEndpoint, presentDelivery, webhookCall } from '../../Webhooks/customer'

/**
 * Send a past delivery again (#86): the exact body, under the same
 * `X-Webhook-Id`, as a new first attempt with fresh retries.
 */
export default new Action({
  name: 'RedeliverWebhookAction',
  description: 'Send a webhook delivery again',
  method: 'POST',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const endpoint = await findTeamEndpoint(teamId, request.getParam('endpoint'))
    const id = String(request.getParam('delivery') ?? '')
    const past = /^[\w-]{1,64}$/.test(id) ? await findWebhookDelivery(id) : null
    if (!past || past.endpointId !== endpoint.id)
      throw new HttpError(404, 'Webhook delivery not found.')
    if (endpoint.status !== 'active')
      return response.json({ message: 'The endpoint is switched off; switch it on before sending again.' }, 409)
    const delivery = await webhookCall(() => redeliverWebhook(past.id))
    return response.json({ data: presentDelivery(delivery) }, 202)
  },
})
