import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { deleteWebhookEndpoint } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'
import { auditWebhook } from '../../Support/audit'
import { requireTeamId } from '../../Support/projects'
import { findTeamEndpoint } from '../../Webhooks/customer'

/** Delete a webhook endpoint of the current team and its delivery log (#86). Attempts already queued stop. */
export default new Action({
  name: 'DeleteWebhookEndpointAction',
  description: 'Delete a webhook endpoint',
  method: 'DELETE',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const endpoint = await findTeamEndpoint(teamId, request.getParam('endpoint'))
    await deleteWebhookEndpoint(endpoint.id)
    await auditWebhook('deleted', teamId, endpoint)
    return response.noContent()
  },
})
