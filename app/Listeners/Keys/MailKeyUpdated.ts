import { defineListener } from '@stacksjs/events'
import { mailKeyChange } from '../../Support/key-mail'

/** `key:updated` → an email to the team's key managers naming what changed (#105, #122). */
export default defineListener({
  listensTo: 'key:updated',
  async handle(event) {
    await mailKeyChange(event.teamId, event.project, { change: 'updated', name: event.name, kind: event.kind, hint: event.hint ?? '', fields: event.fields })
  },
})
