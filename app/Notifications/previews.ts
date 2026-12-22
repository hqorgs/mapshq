import type { NotificationPayload } from '@stacksjs/notifications'
import { config } from '@stacksjs/config'
import { batchCompleted, batchFailed } from './BatchEnded'
import { billingChanged, invoiceAvailable } from './BillingChanged'
import { keyChanged } from './KeyChanged'
import { keyReinstated, keySuspendedForAbuse } from './AbuseDetected'
import { paymentFailed } from './PaymentFailed'
import { securityChanged } from './SecurityChanged'
import { teamChanged } from './TeamChanged'
import { usageThresholdReached } from './UsageThresholdReached'
import { webhookEndpointDisabled } from './WebhookEndpointDisabled'

/**
 * Every email MapsHQ sends its customers (#105), with example facts: what
 * `/dev/emails` previews in local development and what the email snapshot
 * tests render. A new customer email gets an entry here.
 */

const at = new Date('2027-01-15T10:00:00Z')
const keyFacts = { project: 'Storefront', name: 'Checkout', kind: 'secret', hint: 'mapshq_sk_AbCd…wxYz' }
const usage = { meter: 'requests' as const, used: 80_000, limit: 100_000, resetAt: new Date('2027-02-01T00:00:00Z'), overageCentsPerUnit: null, projectedOverage: null }
const abuse = { action: 'suspend' as never, keyId: 7, keyName: 'Public site', teamId: 3, windowStart: at, requests: 12_000, score: 0.93, signals: { distinctPrefixes: 0.9, prefixSequence: 0.2, houseNumberWalk: 0.8, proximitySweep: 0.1, noSession: 0.7 } }

/** Every customer email by name, built from fixed example facts. */
export const EMAIL_PREVIEWS: Record<string, () => NotificationPayload> = {
  'subscription-started': () => billingChanged({ kind: 'started', plan: 'pro' }),
  'plan-changed': () => billingChanged({ kind: 'plan_changed', from: 'pro', to: 'business' }),
  'cancellation-scheduled': () => billingChanged({ kind: 'cancellation_scheduled', plan: 'pro', endsAt: new Date('2027-01-31T00:00:00Z') }),
  'cancellation-withdrawn': () => billingChanged({ kind: 'cancellation_withdrawn', plan: 'pro' }),
  'subscription-cancelled': () => billingChanged({ kind: 'cancelled', plan: 'pro' }),
  'payment-recovered': () => billingChanged({ kind: 'payment_recovered', plan: 'pro', amount: 2900, currency: 'usd' }),
  'invoice-available': () => invoiceAvailable({ number: 'MHQ-0012', amount: 2900, currency: 'usd', paidAt: at }),
  'payment-failed-retrying': () => paymentFailed({ plan: 'pro', amountDue: 2900, currency: 'usd', nextAttempt: new Date('2027-01-18T00:00:00Z') }),
  'payment-failed-plan-ended': () => paymentFailed({ plan: 'pro', amountDue: 2900, currency: 'usd', nextAttempt: null }),
  'usage-at-80': () => usageThresholdReached({ ...usage, plan: 'free', threshold: 80, overage: false }),
  'usage-at-100-free': () => usageThresholdReached({ ...usage, plan: 'free', threshold: 100, used: 100_000, overage: false }),
  'usage-at-100-overage': () => usageThresholdReached({ ...usage, plan: 'pro', threshold: 100, used: 100_000, overage: true, overageCentsPerUnit: 0.05, projectedOverage: 20_000 }),
  'key-created': () => keyChanged({ ...keyFacts, change: 'created' }),
  'key-updated': () => keyChanged({ ...keyFacts, change: 'updated', fields: ['scopes', 'allowedOrigins'] }),
  'key-rotated': () => keyChanged({ ...keyFacts, change: 'rotated', previousHint: 'mapshq_sk_Zz99…1234', validUntil: '2027-01-16T10:00:00Z' }),
  'key-revoked': () => keyChanged({ ...keyFacts, change: 'revoked' }),
  'key-suspended-for-abuse': () => keySuspendedForAbuse(abuse),
  'key-reinstated': () => keyReinstated('Public site'),
  'two-factor-on': () => securityChanged('two-factor-enabled', at),
  'two-factor-off': () => securityChanged('two-factor-disabled', at),
  'recovery-codes': () => securityChanged('recovery-codes-regenerated', at),
  'passkey-added': () => securityChanged('passkey-added', at),
  'passkey-removed': () => securityChanged('passkey-removed', at),
  'social-linked': () => securityChanged('social-linked', at, 'github'),
  'social-unlinked': () => securityChanged('social-unlinked', at, 'google'),
  'member-joined': () => teamChanged({ kind: 'joined', team: 'Acme Maps', member: 'Ada Lovelace', role: 'member' }),
  'member-left': () => teamChanged({ kind: 'left', team: 'Acme Maps', member: 'Ada Lovelace' }),
  'removed-from-team': () => teamChanged({ kind: 'removed', team: 'Acme Maps' }),
  'role-changed': () => teamChanged({ kind: 'role_changed', team: 'Acme Maps', from: 'member', to: 'admin' }),
  'ownership-received': () => teamChanged({ kind: 'ownership_received', team: 'Acme Maps', from: 'Grace Hopper' }),
  'ownership-handed-over': () => teamChanged({ kind: 'ownership_handed_over', team: 'Acme Maps', to: 'Ada Lovelace', role: 'admin' }),
  'batch-completed': () => batchCompleted({ id: 'b_01', mode: 'search', project: 'Storefront', rows: 1000, processed: 1000, matched: 987 }),
  'batch-failed': () => batchFailed({ id: 'b_02', mode: 'verify', project: 'Storefront', rows: 1000, processed: 400, refundedRows: 600 }),
  'webhook-endpoint-switched-off': () => webhookEndpointDisabled({ url: 'https://example.test/hooks', failureCount: 20, reason: 'HTTP 500' }),
}

/** Previews are served only where the app runs for its developer: local or development, never staging or production. */
export function emailPreviewsEnabled(env: unknown = config.app.env): boolean {
  return ['local', 'development', 'dev'].includes(String(env ?? '').trim().toLowerCase())
}
