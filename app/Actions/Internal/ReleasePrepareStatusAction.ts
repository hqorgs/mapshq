import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { prepareState, refuseWithoutSecret, validRelease } from '../../Data/releaseControl'

/** `GET /api/internal/release/prepare?release=` (#99): where a prepare stands on this box. */
export default new Action({
  name: 'ReleasePrepareStatusAction',
  description: 'Where preparing an index release stands on this box',
  method: 'GET',

  async handle(request) {
    const refused = refuseWithoutSecret(request)
    if (refused)
      return refused
    const release = validRelease(request.get('release'))
    if (!release)
      return response.json({ error: 'release is a release id' }, 422)
    return response.json(await prepareState(release))
  },
})
