import type { NotificationPayload } from '@stacksjs/notifications'
import { siteUrl } from '../Support/seo'

/** What happened to a key (#105, #122). */
export type KeyChange = 'created' | 'updated' | 'rotated' | 'revoked'

/** What a key email says: the key by its label and last four characters, never the key (#105). */
export interface KeyChangedFacts {
  change: KeyChange
  project: string
  name: string
  kind: string
  /** The key's stored hint (`mapshq_sk_AbCd…wxYz`); only its last four characters are shown. */
  hint: string
  /** For `updated`: the fields that changed. */
  fields?: string[]
  /** For `rotated`: the previous key's hint, and until when it keeps working. */
  previousHint?: string
  validUntil?: string
}

/** `mapshq_sk_AbCd…wxYz` → `…wxYz`: never more of a key than its last four characters. */
export function lastFour(hint: string): string {
  const tail = hint.replace(/[^0-9a-z]/gi, '').slice(-4)
  return tail ? `…${tail}` : '…'
}

const FIELD_NAMES: Record<string, string> = { name: 'name', scopes: 'scopes', allowedOrigins: 'allowed origins', allowedIps: 'allowed IP ranges' }

export function keysUrl(): string {
  return `${siteUrl()}/dashboard/keys`
}

export function keyChanged(facts: KeyChangedFacts): NotificationPayload {
  const label = `"${facts.name}" (${facts.kind}, ${lastFour(facts.hint)})`
  const audit = 'The audit log shows who made the change.'
  const content: Record<KeyChange, { subject: string, body: string[] }> = {
    created: {
      subject: `New API key in ${facts.project}`,
      body: [`A ${facts.kind} API key, ${label}, was created in ${facts.project}.`, `If nobody on your team expected it, revoke it from the dashboard. ${audit}`],
    },
    updated: {
      subject: `API key ${lastFour(facts.hint)} changed in ${facts.project}`,
      body: [`The ${(facts.fields ?? []).map(f => FIELD_NAMES[f] ?? f).join(', ') || 'rules'} of API key ${label} in ${facts.project} changed.`, `It takes effect everywhere within a minute. ${audit}`],
    },
    rotated: {
      subject: `API key ${lastFour(facts.previousHint ?? facts.hint)} rotated in ${facts.project}`,
      body: [
        `API key "${facts.name}" in ${facts.project} was rotated. The new key ends in ${lastFour(facts.hint)}.`,
        facts.validUntil
          ? `The previous key, ${lastFour(facts.previousHint ?? '')}, keeps working until ${new Date(facts.validUntil).toUTCString()}, then stops. Move your clients to the new key before then. ${audit}`
          : `The previous key, ${lastFour(facts.previousHint ?? '')}, stopped working. ${audit}`,
      ],
    },
    revoked: {
      subject: `API key ${lastFour(facts.hint)} revoked in ${facts.project}`,
      body: [`API key ${label} in ${facts.project} was revoked. Requests that use it are refused.`, audit],
    },
  }
  const { subject, body } = content[facts.change]
  return {
    subject,
    body: body.join('\n\n'),
    action: { url: keysUrl(), label: 'Review API keys' },
    // Only what the email says: never the key, never a full hint.
    data: { change: facts.change, project: facts.project, name: facts.name, kind: facts.kind, last_four: lastFour(facts.hint) },
  }
}
