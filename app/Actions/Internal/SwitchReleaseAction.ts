import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { refuseWithoutSecret, switchToPrepared, validRelease } from '../../Data/releaseControl'
import { PublishError } from '../../Search/publish'

/** `POST /api/internal/release/switch` (#99): switch this box to a release it prepared. 409 when it did not. */
export default new Action({
  name: 'SwitchReleaseAction',
  description: 'Switch this box to an index release it prepared',
  method: 'POST',

  async handle(request) {
    const refused = refuseWithoutSecret(request)
    if (refused)
      return refused
    const release = validRelease(request.get('release'))
    if (!release)
      return response.json({ error: 'release is a release id' }, 422)
    try {
      return response.json(await switchToPrepared(release))
    }
    catch (error) {
      if (error instanceof PublishError)
        return response.json({ error: error.message }, 409)
      throw error
    }
  },
})
