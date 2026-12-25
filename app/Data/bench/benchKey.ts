import { createApiKey } from '@stacksjs/auth'
import { INTERNAL_SCOPE } from '../../Billing/meter'
import Project from '../../Models/Project'
import { KEY_SCOPES, projectOwner } from '../../Support/apiKeys'
import { ensureDevAccount } from '../../Support/devAccount'

/** A key with no rate limit and no bill, on the development account: refused outside a local environment. */
export async function benchKey(name: string): Promise<string> {
  const { projectUuid } = await ensureDevAccount()
  const project = await Project.where('uuid', projectUuid).first()
  const { plaintext } = await createApiKey({ owner: projectOwner(Number(project!.id)), name, kind: 'secret', scopes: [...KEY_SCOPES, INTERNAL_SCOPE] })
  return plaintext
}
