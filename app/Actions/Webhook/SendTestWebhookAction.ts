import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { sendTestWebhook } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'
import { requireTeamId } from '../../Support/projects'
import { findTeamEndpoint, presentDelivery, webhookCall } from '../../Webhooks/customer'

/** Send a `webhook.test` event to one endpoint of the current team (#86), whatever it subscribes to. */
export default new Action({
  name: 'SendTestWebhookAction',
  description: 'Send a test event to a webhook endpoint',
  method: 'POST',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const endpoint = await findTeamEndpoint(teamId, request.getParam('endpoint'))
    if (endpoint.status !== 'active')
      return response.json({ message: 'The endpoint is switched off; switch it on before sending a test event.' }, 409)
    const delivery = await webhookCall(() => sendTestWebhook(endpoint.id))
    return response.json({ data: presentDelivery(delivery) }, 202)
  },
})
