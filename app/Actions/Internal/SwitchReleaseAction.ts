import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { refuseWithoutSecret, switchToPrepared } from '../../Data/releaseControl'
import { PublishError } from '../../Search/publish'
import { checkInput } from '../../Support/actionInput'

/** `POST /api/internal/release/switch` (#99): switch this box to a release it prepared. 409 when it did not. */
export default new Action({
  name: 'SwitchReleaseAction',
  description: 'Switch this box to an index release it prepared',
  method: 'POST',

  async handle(request) {
    const refused = refuseWithoutSecret(request)
    if (refused)
      return refused
    const input = await checkInput<{ release: string }>({ release: request.get('release') }, { release: 'ReleaseId' })
    if (!input.ok)
      return response.json({ error: input.message }, 422)
    const { release } = input.value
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
