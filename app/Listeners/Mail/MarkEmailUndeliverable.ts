import { db } from '@stacksjs/database'
import { defineListener } from '@stacksjs/events'

/**
 * `mail:suppressed` → the accounts using that address are marked undeliverable
 * (#104), with the reason. An unsubscribe is not: it stops marketing mail
 * only, and transactional mail (sign-in links, receipts) still goes.
 */
export default defineListener({
  listensTo: 'mail:suppressed',
  async handle(event) {
    if (event.type === 'unsubscribe')
      return
    const address = event.address.trim().toLowerCase()
    if (!address)
      return
    await db.updateTable('users')
      .set({ email_undeliverable_at: new Date().toISOString(), email_undeliverable_reason: event.type } as never)
      .where('email', '=', address)
      .execute()
  },
})
