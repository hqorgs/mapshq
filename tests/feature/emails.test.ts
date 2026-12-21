import type { NotificationPayload } from '@stacksjs/notifications'
import { describe, expect, it } from 'bun:test'
import { notificationEmailHtml, notificationEmailText } from '@stacksjs/notifications'
import { batchCompleted, batchFailed } from '../../app/Notifications/BatchEnded'
import { billingChanged, invoiceAvailable } from '../../app/Notifications/BillingChanged'
import { keyChanged } from '../../app/Notifications/KeyChanged'
import { keyReinstated, keySuspendedForAbuse } from '../../app/Notifications/AbuseDetected'
import { paymentFailed } from '../../app/Notifications/PaymentFailed'
import { securityChanged } from '../../app/Notifications/SecurityChanged'
import { usageThresholdReached } from '../../app/Notifications/UsageThresholdReached'
import { webhookEndpointDisabled } from '../../app/Notifications/WebhookEndpointDisabled'
import { siteUrl } from '../../app/Support/seo'

/**
 * Every email MapsHQ sends its customers (#105), rendered in the MapsHQ frame
 * (resources/emails/notification.stx) as HTML and text: each says something
 * different in its subject, links only to the configured app URL, carries the
 * footer to email settings and support, and can never print a key, a card
 * number or a password.
 */

const at = new Date('2027-01-15T10:00:00Z')
const keyFacts = { project: 'Storefront', name: 'Checkout', kind: 'secret', hint: 'mapshq_sk_AbCd…wxYz' }
const usage = { meter: 'requests' as const, used: 80_000, limit: 100_000, resetAt: new Date('2027-02-01T00:00:00Z'), overageCentsPerUnit: null, projectedOverage: null }
const abuse = { action: 'suspend' as never, keyId: 7, keyName: 'Public site', teamId: 3, windowStart: at, requests: 12_000, score: 0.93, signals: { distinctPrefixes: 0.9, prefixSequence: 0.2, houseNumberWalk: 0.8, proximitySweep: 0.1, noSession: 0.7 } }

const EMAILS: Record<string, NotificationPayload> = {
  'subscription started': billingChanged({ kind: 'started', plan: 'pro' }),
  'plan changed': billingChanged({ kind: 'plan_changed', from: 'pro', to: 'business' }),
  'cancellation scheduled': billingChanged({ kind: 'cancellation_scheduled', plan: 'pro', endsAt: new Date('2027-01-31T00:00:00Z') }),
  'cancellation withdrawn': billingChanged({ kind: 'cancellation_withdrawn', plan: 'pro' }),
  'subscription cancelled': billingChanged({ kind: 'cancelled', plan: 'pro' }),
  'payment recovered': billingChanged({ kind: 'payment_recovered', plan: 'pro', amount: 2900, currency: 'usd' }),
  'invoice available': invoiceAvailable({ number: 'MHQ-0012', amount: 2900, currency: 'usd', paidAt: at }),
  'payment failed, retrying': paymentFailed({ plan: 'pro', amountDue: 2900, currency: 'usd', nextAttempt: new Date('2027-01-18T00:00:00Z') }),
  'payment failed, plan ended': paymentFailed({ plan: 'pro', amountDue: 2900, currency: 'usd', nextAttempt: null }),
  'usage at 80%': usageThresholdReached({ ...usage, plan: 'free', threshold: 80, overage: false }),
  'usage at 100%, Free': usageThresholdReached({ ...usage, plan: 'free', threshold: 100, used: 100_000, overage: false }),
  'usage at 100%, overage': usageThresholdReached({ ...usage, plan: 'pro', threshold: 100, used: 100_000, overage: true, overageCentsPerUnit: 0.05, projectedOverage: 20_000 }),
  'key created': keyChanged({ ...keyFacts, change: 'created' }),
  'key updated': keyChanged({ ...keyFacts, change: 'updated', fields: ['scopes', 'allowedOrigins'] }),
  'key rotated': keyChanged({ ...keyFacts, change: 'rotated', previousHint: 'mapshq_sk_Zz99…1234', validUntil: '2027-01-16T10:00:00Z' }),
  'key revoked': keyChanged({ ...keyFacts, change: 'revoked' }),
  'key suspended for abuse': keySuspendedForAbuse(abuse),
  'key reinstated': keyReinstated('Public site'),
  'two-factor on': securityChanged('two-factor-enabled', at),
  'two-factor off': securityChanged('two-factor-disabled', at),
  'recovery codes': securityChanged('recovery-codes-regenerated', at),
  'passkey added': securityChanged('passkey-added', at),
  'passkey removed': securityChanged('passkey-removed', at),
  'batch completed': batchCompleted({ id: 'b_01', mode: 'search', project: 'Storefront', rows: 1000, processed: 1000, matched: 987 }),
  'batch failed': batchFailed({ id: 'b_02', mode: 'verify', project: 'Storefront', rows: 1000, processed: 400, refundedRows: 600 }),
  'webhook endpoint switched off': webhookEndpointDisabled({ url: 'https://example.test/hooks', failureCount: 20, reason: 'HTTP 500' }),
}

/** Anything a customer email must never contain: a key, a card number, a password. */
const SECRET = /mapshq_(?:sk|pk)_[A-Za-z0-9]{6,}|\b(?:\d[ -]?){13,19}\b|password\s*[:=]/i

describe('the customer emails (#105)', () => {
  it('give every message its own subject', () => {
    const subjects = Object.values(EMAILS).map(p => p.subject)
    expect(subjects.filter((subject, i) => subjects.indexOf(subject) !== i)).toEqual([])
    for (const subject of subjects)
      expect(String(subject).length).toBeLessThanOrEqual(80)
  })

  for (const [name, payload] of Object.entries(EMAILS)) {
    it(`renders "${name}" in the MapsHQ frame, as HTML and text`, async () => {
      const html = await notificationEmailHtml(payload as never)
      const text = notificationEmailText(payload as never)
      const origin = siteUrl()

      expect(html).toContain('data-mapshq-footer')
      expect(html).toContain(`href="${origin}/dashboard/settings/notifications"`)
      expect(html).toContain(`href="${origin}/support"`)
      if (payload.action)
        expect(payload.action.url.startsWith(origin)).toBe(true)

      for (const part of [html, text, String(payload.subject)]) {
        expect(part).not.toMatch(SECRET)
        expect(part).not.toMatch(/[\u2013\u2014]/)
      }
      const year = String(new Date().getFullYear())
      expect({ subject: payload.subject, text: text.split(year).join('<year>').split(origin).join('<app>') }).toMatchSnapshot()
    })
  }
})
