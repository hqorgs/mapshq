import type { NotificationPayload } from '@stacksjs/notifications'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'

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
  const column = COLUMN[kind]
  const devices = await db.selectFrom('devices')
    .select(['id', 'user_id', 'platform', 'token', column])
    .where('team_id', '=', teamId)
    .where('user_id', 'in', [...userIds])
    .execute() as Array<Record<string, unknown>>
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
        log.warn(`[push] ${kind} alert to device ${device.id} of team ${teamId} failed: ${results.map(r => r.error?.message).filter(Boolean).join('; ')}`)
    }
    catch (error) {
      log.warn(`[push] ${kind} alert to device ${device.id} of team ${teamId} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return reached
}
