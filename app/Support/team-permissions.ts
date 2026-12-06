/**
 * Team permissions (#84): what each role may do, from the one matrix in
 * config/mapshq.ts `teamPermissions`.
 */

import { config } from '@stacksjs/config'

export type TeamPermission = keyof typeof config.mapshq.teamPermissions

/** The roles holding `permission`. */
export function rolesFor(permission: TeamPermission): readonly string[] {
  return config.mapshq.teamPermissions[permission]
}

/** Whether `role` holds `permission`. */
export function roleCan(role: string | null | undefined, permission: TeamPermission): boolean {
  return typeof role === 'string' && rolesFor(permission).includes(role)
}

/** Route middleware that admits members of the current team whose role holds `permission`. */
export function teamCan(permission: TeamPermission): `team:${string}` {
  return `team:${rolesFor(permission).join(',')}`
}
