/**
 * The home page's demo key (#115, config/mapshq.ts `demo`): a publishable
 * key every visitor shares. The server knows it by id, which it finds once by
 * verifying the configured key the way a request's key is verified; a key's
 * `prefix` names only its kind, so nothing short of that tells keys apart.
 */

import { config } from '@stacksjs/config'
import { verifyApiKeyValue } from '@stacksjs/auth'

let lookup: Promise<number | null> | null = null
let lookedUpFor = ''

/** The demo key's id, or null when none is configured or it does not verify (revoked, mistyped, not for the site). */
export function demoKeyId(): Promise<number | null> {
  const configured = String(config.mapshq.demo.key ?? '').trim()
  if (!configured)
    return Promise.resolve(null)
  if (!lookup || lookedUpFor !== configured) {
    lookedUpFor = configured
    // As a request from the site would be verified, so a key that would be
    // refused there (another origin, the wrong kind) is not taken for the demo's.
    lookup = verifyApiKeyValue(configured, { origin: config.mapshq.demo.origins[0] ?? null, scopes: ['geocode'] })
      .then(result => (result.ok ? result.key.id : null))
      // A failed lookup is not remembered: the next request asks again.
      .catch(() => {
        lookup = null
        return null
      })
  }
  return lookup
}

/** Whether `keyId` is the demo key. */
export async function isDemoKey(keyId: number): Promise<boolean> {
  return (await demoKeyId()) === keyId
}

/** Forget the looked-up id. For tests, and after the demo key is rotated in-process. */
export function resetDemoKey(): void {
  lookup = null
  lookedUpFor = ''
}
