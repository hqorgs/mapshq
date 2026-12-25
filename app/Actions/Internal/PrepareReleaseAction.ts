import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { queuePrepare, refuseWithoutSecret } from '../../Data/releaseControl'
import { checkInput } from '../../Support/actionInput'

/** `POST /api/internal/release/prepare` (#99): queue a prepare of a release on this box. 202 with its state. */
export default new Action({
  name: 'PrepareReleaseAction',
  description: 'Queue preparing an index release on this box, for a publish to every box',
  method: 'POST',

  async handle(request) {
    const refused = refuseWithoutSecret(request)
    if (refused)
      return refused
    const input = await checkInput<{ release: string }>({ release: request.get('release') }, { release: 'ReleaseId' })
    if (!input.ok)
      return response.json({ error: input.message }, 422)
    const { release } = input.value
    return response.json(await queuePrepare(release), 202)
  },
})
