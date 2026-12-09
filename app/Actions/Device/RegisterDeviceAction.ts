import type { RequestInstance } from '@stacksjs/types'
import type { DevicePlatform } from '../../Models/Device'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import Device, { DEVICE_PLATFORMS } from '../../Models/Device'

function serializeDevice(d: any) {
  return {
    id: Number(d.id),
    platform: String(d.platform),
    tokenHint: `${String(d.token).slice(0, 8)}…${String(d.token).slice(-4)}`,
    appVersion: d.appVersion ?? d.app_version ?? null,
    alertsQuota: Boolean(d.alertsQuota ?? d.alerts_quota ?? true),
    alertsIncidents: Boolean(d.alertsIncidents ?? d.alerts_incidents ?? true),
    lastSeenAt: d.lastSeenAt ?? d.last_seen_at ?? null,
  }
}

/**
 * Companion mobile push device registration (`GET`/`POST`/`DELETE /api/devices`, #137).
 * Tokens are scoped to the signed-in user and team; re-registering an existing
 * `(platform, token)` updates preferences and `lastSeenAt` idempotently.
 */
export default new Action({
  name: 'RegisterDeviceAction',
  description: 'Register, list, and remove iOS/Android companion push tokens (#137)',

  async handle(request: RequestInstance) {
    const user = await request.user()
    const userId = user?.id !== undefined ? Number(user.id) : 0
    const teamId = await resolveAuthenticatedTeamId(request as never)
    if (!userId || !teamId)
      return response.json({ error: 'Unauthenticated' }, 401)

    const method = request.method.toUpperCase()

    if (method === 'GET') {
      const devices = await Device.where('user_id', userId).where('team_id', teamId).get()
      return response.json({ data: devices.map(serializeDevice) })
    }

    if (method === 'DELETE') {
      const rawId = request.getParam?.('id') ?? request.get('id')
      const id = Number(rawId)
      if (!Number.isInteger(id) || id <= 0)
        return response.json({ error: 'Invalid device id' }, 400)
      const existing = await Device.where('id', id).where('user_id', userId).first()
      if (!existing)
        return response.json({ error: 'Device not found' }, 404)
      await existing.delete()
      return response.json({ deleted: true, id })
    }

    const rawBody = await request.json().catch(() => null)
    const body = (rawBody && typeof rawBody === 'object' ? rawBody : null) as {
      platform?: unknown
      token?: unknown
      appVersion?: unknown
      alertsQuota?: unknown
      alertsIncidents?: unknown
    } | null

    const rawPlatform = typeof body?.platform === 'string' ? body.platform.toLowerCase().trim() : ''
    const token = typeof body?.token === 'string' ? body.token.trim() : ''
    if (!DEVICE_PLATFORMS.includes(rawPlatform as DevicePlatform))
      return response.json({ error: 'platform must be ios or android' }, 422)
    if (token.length < 16 || token.length > 512)
      return response.json({ error: 'token must be between 16 and 512 characters' }, 422)

    const platform = rawPlatform as DevicePlatform
    const appVersion = typeof body?.appVersion === 'string' ? body.appVersion.trim().slice(0, 40) : null
    const alertsQuota = typeof body?.alertsQuota === 'boolean' ? body.alertsQuota : true
    const alertsIncidents = typeof body?.alertsIncidents === 'boolean' ? body.alertsIncidents : true
    const now = new Date().toISOString()

    const existing = await Device.where('platform', platform).where('token', token).first()
    if (existing) {
      await existing.update({
        userId,
        teamId,
        appVersion,
        alertsQuota,
        alertsIncidents,
        lastSeenAt: now,
      })
      const refreshed = await Device.find(Number(existing.id))
      return response.json({ data: serializeDevice(refreshed ?? existing) }, 200)
    }

    const created = await Device.create({
      userId,
      teamId,
      platform,
      token,
      appVersion,
      alertsQuota,
      alertsIncidents,
      lastSeenAt: now,
    })
    return response.json({ data: serializeDevice(created) }, 201)
  },
})
