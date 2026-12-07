import { defineListener } from '@stacksjs/events'
import { mailKeyChange } from '../../Support/key-mail'

/** `key:created` → an email to the team's key managers (#105, #122). */
export default defineListener({
  listensTo: 'key:created',
  async handle(event) {
    await mailKeyChange(event.teamId, event.project, { change: 'created', name: event.name, kind: event.kind, hint: event.hint ?? '' })
  },
})
