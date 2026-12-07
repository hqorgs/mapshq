/**
 * Feature flags (#127) are Stacks feature flags (`@stacksjs/feature-flags`),
 * defined in app/Features and stored by the database driver
 * (config/feature-flags.ts). A team's flags are read and decided through the
 * scope here, so every caller agrees on its scope key, `model:Team:<id>`.
 */

import { Feature } from '@stacksjs/feature-flags'

/** The flag scope of a team. */
export function teamScope(teamId: number): { id: number, featureFlagType: 'Team' } {
  return { id: teamId, featureFlagType: 'Team' }
}

/** The team id a stored scope key names, or null for any other scope. */
export function teamOfScopeKey(scopeKey: string): number | null {
  const match = /^model:Team:(\d+)$/.exec(scopeKey)
  const id = match ? Number(match[1]) : Number.NaN
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/** Whether a team is one of our own apps (app/Features/InternalAccount.ts). */
export function isInternalAccount(teamId: number): Promise<boolean> {
  return Feature.active('internal-account', teamScope(teamId))
}
