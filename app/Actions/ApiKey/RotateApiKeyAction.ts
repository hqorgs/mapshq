import { Action } from '@stacksjs/actions/runtime'
import { rotateApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { HttpError } from '@stacksjs/error-handling'
import { dispatch } from '@stacksjs/events'
import { response } from '@stacksjs/router'
import { findTeamKey, presentKey } from '../../Support/apiKeys'

/**
 * Replace a key with a new one (#70). The old key keeps working for
 * `config.mapshq.keys.rotationOverlapSeconds` so clients can move without an
 * outage, then stops. The new key is in this response only.
 */
export default new Action({
  name: 'RotateApiKeyAction',
  description: 'Rotate an API key, keeping the old one valid for an overlap',
  method: 'POST',

  async handle(request) {
    const { project, key } = await findTeamKey(request, String(request.getParam('project')), String(request.getParam('key')))
    if (key.revokedAt)
      throw new HttpError(409, 'The key is revoked; create a new one.')
    const overlapSeconds = config.mapshq.keys.rotationOverlapSeconds
    const { plaintext, key: successor } = await rotateApiKey(key.id, { overlapSeconds })
    // Mail (#105) and customer webhooks (#86) listen for this.
    dispatch('key:rotated', { projectId: project.id, previous: key.uuid, current: successor.uuid, oldKeyValidUntil: new Date(Date.now() + overlapSeconds * 1000).toISOString() })
    return response.json({ data: { ...presentKey(successor), key: plaintext, previousKeyValidUntil: new Date(Date.now() + overlapSeconds * 1000).toISOString() } }, 201)
  },
})
