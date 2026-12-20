import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { ALERT_KINDS, serializeAlert } from '../../Notifications/alerts'

/**
 * `GET /api/alerts` (#137): the signed-in user's quota and incident alerts
 * for the companion app's Alerts screen, newest first, with whether each was
 * read. They are kept as database notifications when they are sent
 * (app/Notifications/pushAlerts.ts `recordAlert`).
 */
export default new Action({
  name: 'ListAlertsAction',
  description: 'The signed-in user\'s quota and incident alerts',
  method: 'GET',

  async handle(request) {
    const user = await request.user()
    const userId = Number(user?.id ?? 0)
    if (!userId)
      return response.json({ error: 'Unauthenticated' }, 401)
    const rows = await db.selectFrom('notifications')
      .select(['id', 'type', 'data', 'read_at', 'created_at'])
      .where('user_id', '=', userId)
      .where('type', 'in', [...ALERT_KINDS])
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(100)
      .execute() as Array<Record<string, unknown>>
    return response.json({ data: rows.map(serializeAlert) })
  },
})
