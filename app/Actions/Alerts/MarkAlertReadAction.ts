import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { useDatabase } from '@stacksjs/notifications'
import { response } from '@stacksjs/router'
import { ALERT_KINDS } from '../../Notifications/alerts'

/** `POST /api/alerts/{id}/read` (#137): mark one of the signed-in user's own alerts read. */
export default new Action({
  name: 'MarkAlertReadAction',
  description: 'Mark one of the signed-in user\'s alerts read',
  method: 'POST',

  async handle(request) {
    const user = await request.user()
    const userId = Number(user?.id ?? 0)
    if (!userId)
      return response.json({ error: 'Unauthenticated' }, 401)
    const id = Number(request.getParam?.('id') ?? request.get('id'))
    if (!Number.isInteger(id) || id <= 0)
      return response.json({ error: 'Invalid alert id' }, 400)
    const owned = await db.selectFrom('notifications').select(['id'])
      .where('id', '=', id).where('user_id', '=', userId).where('type', 'in', [...ALERT_KINDS])
      .executeTakeFirst()
    if (!owned)
      return response.json({ error: 'Alert not found' }, 404)
    await useDatabase().markAsRead(id, userId)
    return response.json({ id, read: true })
  },
})
