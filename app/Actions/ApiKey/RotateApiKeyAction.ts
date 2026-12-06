import { Action } from '@stacksjs/actions/runtime'
import { rotateApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { HttpError } from '@stacksjs/error-handling'
import { dispatch } from '@stacksjs/events'
import { response } from '@stacksjs/router'
import { activeKeyCount, findTeamKey, presentKey } from '../../Support/apiKeys'
import { auditKey } from '../../Support/audit'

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
    if (project.archivedAt)
      throw new HttpError(409, 'This project is archived; restore it before rotating keys.')
    if (key.revokedAt)
      throw new HttpError(409, 'The key is revoked; create a new one.')
    if (key.suspendedAt)
      throw new HttpError(409, 'The key is suspended; contact support before rotating it.')
    // The successor is one more active key until the old one's overlap ends.
    const max = config.mapshq.keys.maxPerProject
    if (await activeKeyCount(project.id as number) >= max)
      throw new HttpError(409, `A project can have at most ${max} active keys; revoke one before rotating.`)
    const overlapSeconds = config.mapshq.keys.rotationOverlapSeconds
    const { plaintext, key: successor } = await rotateApiKey(key.id, { overlapSeconds })
    await auditKey('rotated', project, key, { properties: { successor: successor.uuid, successor_hint: successor.hint, overlap_seconds: overlapSeconds } })
    // Mail (#105) and customer webhooks (#86) listen for this.
    dispatch('key:rotated', { teamId: Number(project.team_id), projectId: project.id, project: String(project.uuid), previous: key.uuid, current: successor.uuid, oldKeyValidUntil: new Date(Date.now() + overlapSeconds * 1000).toISOString() })
    return response.json({ data: { ...presentKey(successor), key: plaintext, previousKeyValidUntil: new Date(Date.now() + overlapSeconds * 1000).toISOString() } }, 201)
  },
})
