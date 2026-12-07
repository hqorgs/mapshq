import { defineListener } from '@stacksjs/events'
import { mailKeyChange } from '../../Support/key-mail'

/** `key:revoked` → an email to the team's key managers (#105, #122). A whole team being deleted says so once, elsewhere. */
export default defineListener({
  listensTo: 'key:revoked',
  async handle(event) {
    if (!event.hint)
      return
    await mailKeyChange(event.teamId, event.project, { change: 'revoked', name: event.name, kind: event.kind, hint: event.hint })
  },
})
