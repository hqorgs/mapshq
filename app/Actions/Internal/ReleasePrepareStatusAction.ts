import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { prepareState, refuseWithoutSecret } from '../../Data/releaseControl'
import { checkInput } from '../../Support/actionInput'

/** `GET /api/internal/release/prepare?release=` (#99): where a prepare stands on this box. */
export default new Action({
  name: 'ReleasePrepareStatusAction',
  description: 'Where preparing an index release stands on this box',
  method: 'GET',

  async handle(request) {
    const refused = refuseWithoutSecret(request)
    if (refused)
      return refused
    const input = await checkInput<{ release: string }>({ release: request.get('release') }, { release: 'ReleaseId' })
    if (!input.ok)
      return response.json({ error: input.message }, 422)
    const { release } = input.value
    return response.json(await prepareState(release))
  },
})
