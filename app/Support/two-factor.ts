/**
 * The team two-factor requirement (#72). A team's owners and admins can
 * require every member to use a second factor before they reach key
 * management: an authenticator app (TOTP) or a passkey, which is itself
 * phishing-resistant and so counts on its own.
 */

import { db } from '@stacksjs/database'

/** Where a member is sent to turn a second factor on. */
export const ENROL_URL = '/dashboard/settings/security'

/** Whether `userId` signs in with a second factor: TOTP turned on, or at least one passkey. */
export async function hasSecondFactor(userId: number): Promise<boolean> {
  const user = await db.selectFrom('users').select(['two_factor_enabled']).where('id', '=', userId).executeTakeFirst() as { two_factor_enabled?: unknown } | undefined
  if (user && (user.two_factor_enabled === true || Number(user.two_factor_enabled) === 1))
    return true
  const passkey = await db.selectFrom('passkeys').select(['id']).where('user_id', '=', userId).executeTakeFirst()
  return Boolean(passkey)
}

/** Whether the team requires its members to use a second factor. */
export async function teamRequiresTwoFactor(teamId: number): Promise<boolean> {
  const team = await db.selectFrom('teams').select(['require_two_factor']).where('id', '=', teamId).executeTakeFirst() as { require_two_factor?: unknown } | undefined
  return Boolean(team && (team.require_two_factor === true || Number(team.require_two_factor) === 1))
}

/** What a request without a required second factor is answered with, outside a page. */
export function twoFactorRequiredBody(): Record<string, string> {
  return {
    code: 'two_factor_required',
    message: 'Your team requires two-factor authentication. Turn on an authenticator app or add a passkey to continue.',
    enrol_url: ENROL_URL,
  }
}
