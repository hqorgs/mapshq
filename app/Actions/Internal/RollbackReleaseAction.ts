import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { refuseWithoutSecret, rollBackTo, validRelease } from '../../Data/releaseControl'
import { PublishError } from '../../Search/publish'

/** `POST /api/internal/release/rollback` (#99): back to the release the live one replaced, named. 409 otherwise. */
export default new Action({
  name: 'RollbackReleaseAction',
  description: 'Roll this box back to the index release the live one replaced',
  method: 'POST',

  async handle(request) {
    const refused = refuseWithoutSecret(request)
    if (refused)
      return refused
    const release = validRelease(request.get('release'))
    if (!release)
      return response.json({ error: 'release is a release id' }, 422)
    try {
      return response.json(await rollBackTo(release))
    }
    catch (error) {
      if (error instanceof PublishError)
        return response.json({ error: error.message }, 409)
      throw error
    }
  },
})
