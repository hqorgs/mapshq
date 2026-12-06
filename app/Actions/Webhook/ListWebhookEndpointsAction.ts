import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { webhookEndpoints } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'
import { requireTeamId } from '../../Support/projects'
import { presentEndpoint, teamOwner } from '../../Webhooks/customer'

/** The current team's webhook endpoints (#86), oldest first. */
export default new Action({
  name: 'ListWebhookEndpointsAction',
  description: 'List the team\'s webhook endpoints',
  method: 'GET',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const endpoints = await webhookEndpoints(teamOwner(teamId))
    return response.json({ data: endpoints.map(endpoint => presentEndpoint(endpoint)) })
  },
})
