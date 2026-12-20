import type { NotificationPayload } from '@stacksjs/notifications'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { notify, useDatabase } from '@stacksjs/notifications'

/** The alerts a companion app device opts into, each its own switch (#137, `Device`). */
export type PushAlertKind = 'quota' | 'incidents'

const COLUMN: Record<PushAlertKind, 'alerts_quota' | 'alerts_incidents'> = {
  quota: 'alerts_quota',
  incidents: 'alerts_incidents',
}

/** A switch that was never set is on, as the model's default. */
function enabled(value: unknown): boolean {
  return value === null || value === undefined || value === true || value === 1 || value === '1' || value === 'true'
}

/**
 * Push `payload` to the companion app devices (#137) that `userIds` registered
 * on `teamId` and that take `kind` alerts: APNs for iOS, FCM for Android. The
 * caller decides who hears (the same members it mails); each device decides
 * whether it rings. A failed push is logged and never stops the others, nor
 * what the caller sends by email. Returns how many devices it reached.
 */
export async function pushToDevices(teamId: number, userIds: readonly number[], kind: PushAlertKind, payload: NotificationPayload): Promise<number> {
  if (userIds.length === 0)
    return 0
  const devices = await db.selectFrom('devices')
    .select(['id', 'user_id', 'team_id', 'platform', 'token', COLUMN[kind]])
    .where('team_id', '=', teamId)
    .where('user_id', 'in', [...userIds])
    .execute() as Array<Record<string, unknown>>
  return await deliver(devices, kind, payload)
}

/**
 * Push `payload` to every device that takes `kind` alerts, whoever registered
 * it, as long as its user is still an active member of the team it was
 * registered on: for what concerns every customer alike, such as a StatusHQ
 * incident (#106).
 */
export async function pushToAllDevices(kind: PushAlertKind, payload: NotificationPayload): Promise<number> {
  return await deliver(await subscribedDevices(kind), kind, payload)
}

/** The users with at least one device that takes `kind` alerts, on a team they are still active on. */
export async function usersTakingAlerts(kind: PushAlertKind): Promise<number[]> {
  return [...new Set((await subscribedDevices(kind)).map(d => Number(d.user_id)))]
}

async function subscribedDevices(kind: PushAlertKind): Promise<Array<Record<string, unknown>>> {
  const devices = await db.selectFrom('devices')
    .select(['id', 'user_id', 'team_id', 'platform', 'token', COLUMN[kind]])
    .execute() as Array<Record<string, unknown>>
  const members = await db.selectFrom('team_members')
    .select(['team_id', 'user_id'])
    .where('status', '=', 'active')
    .execute() as Array<{ team_id: unknown, user_id: unknown }>
  const active = new Set(members.map(m => `${Number(m.team_id)}:${Number(m.user_id)}`))
  return devices.filter(d => enabled(d[COLUMN[kind]]) && active.has(`${Number(d.team_id)}:${Number(d.user_id)}`))
}

/**
 * Keep `payload` on each of `userIds`' Alerts screens (#137), as a database
 * notification of its `data.kind` that stays unread until they mark it.
 * `key` names the alert: recording it twice for one user keeps one.
 */
export async function recordAlert(userIds: readonly number[], payload: NotificationPayload, key: string): Promise<void> {
  const kind = String(payload.data?.kind ?? 'alert')
  for (const userId of new Set(userIds)) {
    try {
      await useDatabase().send({ userId, type: kind, data: { title: payload.subject ?? '', body: payload.body, ...payload.data }, idempotencyKey: `${key}:${userId}` })
    }
    catch (error) {
      log.warn(`[alerts] keeping ${kind} alert ${key} for user ${userId} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

async function deliver(devices: ReadonlyArray<Record<string, unknown>>, kind: PushAlertKind, payload: NotificationPayload): Promise<number> {
  const column = COLUMN[kind]
  let reached = 0
  for (const device of devices) {
    if (!enabled(device[column]))
      continue
    try {
      const results = await notify({
        userId: Number(device.user_id),
        pushTokens: String(device.token),
        pushDriver: device.platform === 'ios' ? 'apns' : 'fcm',
      }, payload, ['push'])
      if (results.some(r => r.success))
        reached++
      else if (results.length)
        log.warn(`[push] ${kind} alert to device ${device.id} of team ${device.team_id} failed: ${results.map(r => r.error?.message).filter(Boolean).join('; ')}`)
    }
    catch (error) {
      log.warn(`[push] ${kind} alert to device ${device.id} of team ${device.team_id} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return reached
}
