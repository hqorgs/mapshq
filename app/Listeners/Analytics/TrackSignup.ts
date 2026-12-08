import { defineListener } from '@stacksjs/events'
import { trackProductEvent } from '../../Analytics/events'

/** `user:registered` → `signup_completed` (#103), a count with no properties. */
export default defineListener({
  listensTo: 'user:registered',
  async handle() {
    await trackProductEvent('signup_completed')
  },
})
