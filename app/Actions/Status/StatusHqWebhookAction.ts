import { Action } from '@stacksjs/actions/runtime'
import { cache } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { response } from '@stacksjs/router'
import { pushToAllDevices, recordAlert, usersTakingAlerts } from '../../Notifications/pushAlerts'
import { statusIncidentPush } from '../../Notifications/QuotaThreshold'
import { verifySharedSecret } from '../../Support/sharedSecret'

const EVENTS = ['incident.opened', 'incident.resolved'] as const
/** StatusHQ retries a failed delivery; a delivery already pushed is remembered this long. */
const SEEN_SECONDS = 7 * 24 * 60 * 60

/**
 * `POST /api/webhooks/statushq` (#137, #106): StatusHQ's webhook notification
 * channel, pointed at this URL with `Authorization: Bearer
 * <STATUSHQ_WEBHOOK_SECRET>` among its headers, posts each MapsHQ incident
 * as it opens and as it resolves. Every companion app device that takes
 * incident alerts hears each once. StatusHQ does not sign its webhooks, so the
 * shared secret is what authenticates them. Other notices on the channel
 * (a certificate or domain warning) carry no incident and are ignored.
 */
export default new Action({
  name: 'StatusHqWebhookAction',
  description: 'Push StatusHQ incidents to the companion app',
  method: 'POST',

  async handle(request) {
    const secret = String(config.mapshq.monitoring.webhookSecret ?? '')
    if (!secret)
      return response.json({ error: 'The StatusHQ webhook is not configured' }, 503)
    const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? null
    if (!verifySharedSecret(bearer, secret))
      return response.json({ error: 'Unauthorized' }, 401)

    const event = String(request.get('event') ?? '')
    const incident = request.get('incident') as { id?: unknown, status?: unknown } | undefined
    if (!(EVENTS as readonly string[]).includes(event) || incident?.id === undefined || incident.id === null)
      return response.json({ ignored: true }, 202)

    const id = String(incident.id)
    const seen = `statushq:incident:${id}:${event}`
    if (await cache.get(seen))
      return response.json({ pushed: 0, duplicate: true })
    await cache.set(seen, 1, SEEN_SECONDS)

    const subject = String(request.get('subject') ?? '').trim()
    const monitor = request.get('monitor') as { name?: unknown } | undefined
    const payload = statusIncidentPush({
      id,
      title: subject || String(monitor?.name ?? 'MapsHQ incident'),
      status: String(incident.status ?? (event === 'incident.resolved' ? 'resolved' : 'open')),
    })
    await recordAlert(await usersTakingAlerts('incidents'), payload, `statushq:${id}:${event}`)
    const pushed = await pushToAllDevices('incidents', payload)
    return response.json({ pushed })
  },
})
