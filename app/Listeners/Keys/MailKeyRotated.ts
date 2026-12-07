import { defineListener } from '@stacksjs/events'
import { mailKeyChange } from '../../Support/key-mail'

/** `key:rotated` → an email to the team's key managers with the old key's last day (#105, #122). */
export default defineListener({
  listensTo: 'key:rotated',
  async handle(event) {
    if (!event.name || !event.hint)
      return
    // A rotation with no overlap revoked the old key at once: there is no last day to name.
    const overlapping = new Date(event.oldKeyValidUntil).getTime() > Date.now()
    await mailKeyChange(event.teamId, event.project, { change: 'rotated', name: event.name, kind: event.kind ?? 'secret', hint: event.hint, ...(event.previousHint ? { previousHint: event.previousHint } : {}), ...(overlapping ? { validUntil: event.oldKeyValidUntil } : {}) })
  },
})
