import { Action } from '@stacksjs/actions/runtime'
import { updateApiKey } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { response } from '@stacksjs/router'
import { checkKeyRules, findTeamKey, presentKey, stringList } from '../../Support/apiKeys'
import { auditKey } from '../../Support/audit'

/** Rename a key or change its scopes and restrictions (#70); the key itself does not change. */
export default new Action({
  name: 'UpdateApiKeyAction',
  description: 'Change an API key\'s name, scopes or restrictions',
  method: 'PATCH',

  async handle(request) {
    const { project, key } = await findTeamKey(request, String(request.getParam('project')), String(request.getParam('key')))
    if (key.revokedAt)
      throw new HttpError(409, 'The key is revoked.')
    const has = (name: string) => request.get(name) !== undefined && request.get(name) !== null
    const rules = {
      kind: key.kind,
      scopes: has('scopes') ? stringList(request.get('scopes')) : key.scopes,
      allowedOrigins: has('allowed_origins') ? stringList(request.get('allowed_origins')) : key.allowedOrigins,
      allowedIps: has('allowed_ips') ? stringList(request.get('allowed_ips')) : key.allowedIps,
    }
    checkKeyRules(rules)
    const name = has('name') ? String(request.get('name')).trim() : undefined
    if (name !== undefined && (!name || name.length > 100))
      throw new HttpError(422, 'A key needs a name of at most 100 characters.')
    const updated = await updateApiKey(key.id, { ...(name !== undefined ? { name } : {}), scopes: rules.scopes, allowedOrigins: rules.allowedOrigins, allowedIps: rules.allowedIps })
    const changes: Record<string, { from: unknown, to: unknown }> = {}
    const before: Record<string, unknown> = { name: key.name, scopes: key.scopes, allowed_origins: key.allowedOrigins, allowed_ips: key.allowedIps }
    const after: Record<string, unknown> = { name: updated!.name, scopes: updated!.scopes, allowed_origins: updated!.allowedOrigins, allowed_ips: updated!.allowedIps }
    for (const field of Object.keys(after)) {
      if (JSON.stringify(before[field]) !== JSON.stringify(after[field]))
        changes[field] = { from: before[field], to: after[field] }
    }
    if (Object.keys(changes).length > 0)
      await auditKey('updated', project, updated!, { changes })
    return response.json({ data: presentKey(updated!) })
  },
})
