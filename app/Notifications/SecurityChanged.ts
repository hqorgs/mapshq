import type { NotificationPayload } from '@stacksjs/notifications'
import { config } from '@stacksjs/config'

/** The changes to how an account signs in that its holder is told about (#72, #73). */
export type SecurityChange =
  | 'two-factor-enabled'
  | 'two-factor-disabled'
  | 'recovery-codes-regenerated'
  | 'passkey-added'
  | 'passkey-removed'
  | 'social-linked'
  | 'social-unlinked'

/** What each change says; the argument is the sign-in provider of a social change. */
const WHAT: Record<SecurityChange, (provider: string) => { subject: string, line: string }> = {
  'two-factor-enabled': () => ({ subject: 'Two-factor authentication is on', line: 'Two-factor authentication was turned on for your MapsHQ account. Signing in now asks for a code from your authenticator app.' }),
  'two-factor-disabled': () => ({ subject: 'Two-factor authentication is off', line: 'Two-factor authentication was turned off for your MapsHQ account. Signing in now needs only your password.' }),
  'recovery-codes-regenerated': () => ({ subject: 'New recovery codes were made', line: 'New two-factor recovery codes were made for your MapsHQ account. The ones you had before no longer work.' }),
  'passkey-added': () => ({ subject: 'A passkey was added', line: 'A passkey was added to your MapsHQ account. It can be used to sign in without your password.' }),
  'passkey-removed': () => ({ subject: 'A passkey was removed', line: 'A passkey was removed from your MapsHQ account. It can no longer be used to sign in.' }),
  'social-linked': provider => ({ subject: `${provider} sign-in was connected`, line: `A ${provider} account was connected to your MapsHQ account. Whoever signs in to that ${provider} account can now open your MapsHQ account.` }),
  'social-unlinked': provider => ({ subject: `${provider} sign-in was disconnected`, line: `A ${provider} account was disconnected from your MapsHQ account. It can no longer be used to sign in.` }),
}

const PROVIDER_NAMES: Readonly<Record<string, string>> = { github: 'GitHub', google: 'Google' }

/** Where the account holder reviews and undoes it. */
export const SECURITY_URL = '/dashboard/settings/security'

/**
 * Tells the account holder about a change to how they sign in, so one they
 * did not make is noticed. It says what changed and when, never a code or a
 * secret.
 */
export function securityChanged(change: SecurityChange, at: Date = new Date(), provider = ''): NotificationPayload {
  const { subject, line } = WHAT[change](PROVIDER_NAMES[provider] ?? provider)
  const when = at.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' })
  const base = String(config.app.url || '').replace(/\/+$/, '')
  const origin = base && !/^https?:\/\//.test(base) ? `https://${base}` : base
  return {
    subject: `MapsHQ: ${subject}`,
    body: [
      `${line}`,
      `This happened on ${when} UTC.`,
      'If this was you, there is nothing to do. If it was not, change your password and review your security settings now: someone else may be signed in to your account.',
    ].join('\n\n'),
    action: { url: `${origin}${SECURITY_URL}`, label: 'Review security settings' },
    data: { change, at: at.toISOString() },
  }
}
