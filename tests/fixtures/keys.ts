import { createApiKey } from '@stacksjs/auth'

/**
 * A secret key for feature tests of `/v1` (#74), on a project id that need
 * not exist: verification checks the key, not the project. Call it after
 * `refreshDatabase()`, which creates the keys table.
 */
export async function testKey(scopes: string[] = ['geocode', 'verify', 'batch', 'tiles', 'usage:read']): Promise<{ key: string, headers: { 'X-MapsHQ-Key': string } }> {
  const { plaintext } = await createApiKey({ owner: { type: 'Project', id: 1 }, name: 'feature tests', kind: 'secret', scopes })
  return { key: plaintext, headers: { 'X-MapsHQ-Key': plaintext } }
}
