import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { queuePrepare, refuseWithoutSecret, validRelease } from '../../Data/releaseControl'

/** `POST /api/internal/release/prepare` (#99): queue a prepare of a release on this box. 202 with its state. */
export default new Action({
  name: 'PrepareReleaseAction',
  description: 'Queue preparing an index release on this box, for a publish to every box',
  method: 'POST',

  async handle(request) {
    const refused = refuseWithoutSecret(request)
    if (refused)
      return refused
    const release = validRelease(request.get('release'))
    if (!release)
      return response.json({ error: 'release is a release id' }, 422)
    return response.json(await queuePrepare(release), 202)
  },
})
