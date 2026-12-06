import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { HttpError } from '@stacksjs/error-handling'
import { createWebhookEndpoint, webhookEndpoints } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'
import { stringList } from '../../Support/apiKeys'
import { auditWebhook } from '../../Support/audit'
import { requireTeamId } from '../../Support/projects'
import { presentEndpoint, teamOwner, webhookCall } from '../../Webhooks/customer'

/**
 * Register a webhook endpoint for the current team (#86). The URL must be
 * public HTTPS; `events` are names from `GET /api/webhooks/events`, or `*`.
 * The signing secret is in this response only.
 */
export default new Action({
  name: 'CreateWebhookEndpointAction',
  description: 'Register a webhook endpoint',
  method: 'POST',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const url = request.get('url')
    if (typeof url !== 'string' || url.length === 0 || url.length > 2048)
      throw new HttpError(422, 'url must be an HTTPS URL of at most 2048 characters.')
    const events = stringList(request.get('events'))
    const max = config.mapshq.webhooks.maxEndpointsPerTeam
    if ((await webhookEndpoints(teamOwner(teamId))).length >= max)
      throw new HttpError(409, `A team can have at most ${max} webhook endpoints; delete one first.`)

    const { endpoint, secret } = await webhookCall(() => createWebhookEndpoint(teamOwner(teamId), { url, events }))
    await auditWebhook('created', teamId, endpoint, { properties: { events: endpoint.events } })
    return response.json({ data: { ...presentEndpoint(endpoint), secret } }, 201)
  },
})
