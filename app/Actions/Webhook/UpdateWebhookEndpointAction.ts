import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { disableWebhookEndpoint, enableWebhookEndpoint, findWebhookEndpoint, updateWebhookEndpoint } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'
import { stringList } from '../../Support/apiKeys'
import { auditWebhook } from '../../Support/audit'
import { requireTeamId } from '../../Support/projects'
import { findTeamEndpoint, presentEndpoint, webhookCall } from '../../Webhooks/customer'

/**
 * Change a webhook endpoint of the current team (#86): its `url`, its
 * `events`, or `enabled` to switch it off and on. Switching it on clears
 * its run of failures.
 */
export default new Action({
  name: 'UpdateWebhookEndpointAction',
  description: 'Change a webhook endpoint',
  method: 'PATCH',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const before = await findTeamEndpoint(teamId, request.getParam('endpoint'))
    const rawUrl = request.get('url')
    const rawEvents = request.get('events')
    const rawEnabled = request.get('enabled')
    if (rawUrl === undefined && rawEvents === undefined && rawEnabled === undefined)
      throw new HttpError(422, 'Send url, events or enabled.')
    if (rawUrl !== undefined && (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048))
      throw new HttpError(422, 'url must be an HTTPS URL of at most 2048 characters.')
    if (rawEnabled !== undefined && typeof rawEnabled !== 'boolean')
      throw new HttpError(422, 'enabled must be true or false.')

    const input: { url?: string, events?: string[] } = {}
    if (rawUrl !== undefined)
      input.url = rawUrl as string
    if (rawEvents !== undefined)
      input.events = stringList(rawEvents)
    if (input.url !== undefined || input.events !== undefined) {
      await webhookCall(() => updateWebhookEndpoint(before.id, input))
      const changes: Record<string, { from: unknown, to: unknown }> = {}
      if (input.url !== undefined && input.url !== before.url)
        changes.url = { from: before.url, to: input.url }
      if (input.events !== undefined)
        changes.events = { from: before.events, to: input.events }
      await auditWebhook('updated', teamId, { id: before.id, url: input.url ?? before.url }, { changes })
    }
    if (rawEnabled === true && before.status !== 'active') {
      await enableWebhookEndpoint(before.id)
      await auditWebhook('enabled', teamId, before)
    }
    if (rawEnabled === false && before.status === 'active') {
      await disableWebhookEndpoint(before.id, 'Switched off by the team.')
      await auditWebhook('disabled', teamId, before)
    }
    return response.json({ data: presentEndpoint((await findWebhookEndpoint(before.id))!) })
  },
})
