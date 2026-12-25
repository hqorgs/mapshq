import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { refuseWithoutSecret, rollBackTo } from '../../Data/releaseControl'
import { PublishError } from '../../Search/publish'
import { checkInput } from '../../Support/actionInput'

/** `POST /api/internal/release/rollback` (#99): back to the release the live one replaced, named. 409 otherwise. */
export default new Action({
  name: 'RollbackReleaseAction',
  description: 'Roll this box back to the index release the live one replaced',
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
      return response.json(await rollBackTo(release))
    }
    catch (error) {
      if (error instanceof PublishError)
        return response.json({ error: error.message }, 409)
      throw error
    }
  },
})
