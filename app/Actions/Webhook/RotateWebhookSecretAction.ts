import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { rotateWebhookSecret } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'
import { auditWebhook } from '../../Support/audit'
import { requireTeamId } from '../../Support/projects'
import { findTeamEndpoint } from '../../Webhooks/customer'

/** Longest overlap a rotation may ask for: a week. */
const MAX_OVERLAP_SECONDS = 7 * 24 * 60 * 60

/**
 * Replace a webhook endpoint's signing secret (#86). For `overlap_seconds`
 * (default a day, at most a week) every delivery is signed with both, so the
 * receiver can switch without rejecting anything. The new secret is in this
 * response only.
 */
export default new Action({
  name: 'RotateWebhookSecretAction',
  description: 'Rotate a webhook endpoint\'s signing secret',
  method: 'POST',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const endpoint = await findTeamEndpoint(teamId, request.getParam('endpoint'))
    const raw = request.get('overlap_seconds')
    const overlapSeconds = raw === undefined || raw === null || raw === '' ? 86_400 : Number(raw)
    if (!Number.isInteger(overlapSeconds) || overlapSeconds < 0 || overlapSeconds > MAX_OVERLAP_SECONDS)
      throw new HttpError(422, `overlap_seconds is a whole number from 0 to ${MAX_OVERLAP_SECONDS}.`)
    const { secret, previousSecretExpiresAt } = await rotateWebhookSecret(endpoint.id, { overlapSeconds })
    await auditWebhook('secret_rotated', teamId, endpoint, { properties: { overlap_seconds: overlapSeconds } })
    return response.json({ data: { id: endpoint.id, secret, previous_secret_valid_until: new Date(previousSecretExpiresAt).toISOString() } })
  },
})
