import { defineListener } from '@stacksjs/events'
import { trackProductEvent } from '../../Analytics/events'

/** `key:created` → `key_created` (#103), with the key's kind and nothing that names it. */
export default defineListener({
  listensTo: 'key:created',
  async handle(event) {
    await trackProductEvent('key_created', { kind: event.kind })
  },
})
