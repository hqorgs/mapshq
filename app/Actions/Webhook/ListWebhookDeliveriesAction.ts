import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { webhookDeliveries } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'
import { requireTeamId } from '../../Support/projects'
import { findTeamEndpoint, presentDelivery } from '../../Webhooks/customer'

/** A webhook endpoint's delivery log (#86): every attempt, newest first, `limit` 1-100 (default 25). */
export default new Action({
  name: 'ListWebhookDeliveriesAction',
  description: 'List a webhook endpoint\'s deliveries',
  method: 'GET',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const endpoint = await findTeamEndpoint(teamId, request.getParam('endpoint'))
    const raw = request.get('limit')
    const limit = raw === undefined || raw === null || raw === '' ? 25 : Number(raw)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new HttpError(422, 'limit is a whole number from 1 to 100.')
    const deliveries = await webhookDeliveries(endpoint.id, limit)
    return response.json({ data: deliveries.map(presentDelivery) })
  },
})
