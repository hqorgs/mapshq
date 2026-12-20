import { db } from '@stacksjs/database'
import { defineListener } from '@stacksjs/events'

/** `user:email-changed` → a new address has not bounced yet (#104): the mark goes. */
export default defineListener({
  listensTo: 'user:email-changed',
  async handle(event) {
    await db.updateTable('users')
      .set({ email_undeliverable_at: null, email_undeliverable_reason: null } as never)
      .where('id', '=', Number(event.id))
      .execute()
  },
})
