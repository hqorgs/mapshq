import type { ApiKeyKind } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { createApiKey, listApiKeys } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { HttpError } from '@stacksjs/error-handling'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { auditKey } from '../../Support/audit'
import { checkKeyRules, presentKey, projectOwner, stringList } from '../../Support/apiKeys'
import { findTeamProject } from '../../Support/projects'

/**
 * Create an API key for a project of the current team (#70). The full key is
 * in this response only; afterwards only its hint is shown.
 */
export default new Action({
  name: 'CreateApiKeyAction',
  description: 'Create an API key for a project',
  method: 'POST',

  validations: {
    name: { rule: schema.string().required().min(1).max(100), message: 'A key needs a name of at most 100 characters.' },
    kind: { rule: schema.enum(['publishable', 'secret']).required(), message: 'kind must be publishable or secret.' },
  },

  async handle(request) {
    const project = await findTeamProject(request, String(request.getParam('project')))
    if (project.archivedAt)
      throw new HttpError(409, 'The project is archived.')
    const owner = projectOwner(project.id as number)
    const live = (await listApiKeys(owner)).filter(k => !k.revokedAt)
    if (live.length >= config.mapshq.keys.maxPerProject)
      throw new HttpError(409, `A project can have at most ${config.mapshq.keys.maxPerProject} keys; revoke one first.`)

    const kind = String(request.get('kind')) as ApiKeyKind
    const rules = {
      kind,
      scopes: stringList(request.get('scopes')),
      allowedOrigins: stringList(request.get('allowed_origins')),
      allowedIps: stringList(request.get('allowed_ips')),
    }
    if (!rules.scopes.length)
      rules.scopes = kind === 'publishable' ? ['geocode'] : ['geocode', 'verify', 'batch', 'tiles']
    checkKeyRules(rules)
    const expires = request.get('expires_at') ? new Date(String(request.get('expires_at'))) : null
    if (expires && (Number.isNaN(expires.getTime()) || expires.getTime() <= Date.now()))
      throw new HttpError(422, 'expires_at must be a date in the future.')

    const { plaintext, key } = await createApiKey({ owner, name: String(request.get('name')).trim(), ...rules, expiresAt: expires })
    await auditKey('created', project, key, { properties: { scopes: key.scopes } })
    return response.json({ data: { ...presentKey(key), key: plaintext } }, 201)
  },
})
