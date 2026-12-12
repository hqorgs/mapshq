import type { NotificationConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

/**
 * **Notification Configuration**
 *
 * This configuration defines all of your notification options. Because Stacks is fully-typed,
 * you may hover any of the options below and the definitions will be provided. In case
 * you have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  default: 'email',

  /**
   * **Delivery Tracking**
   *
   * Every send is recorded to `notification_deliveries` - channel, recipient,
   * subject, status and any error - which is what the dashboard's notification
   * pages read. On by default: the value is in not having to remember to
   * enable it before the send you needed to explain.
   *
   * `channels` narrows it. Omitted or empty means every channel, so a
   * high-volume push channel can be excluded without losing the email trail:
   *
   *   tracking: { enabled: true, channels: ['email', 'sms'], body: true }
   *
   * `body: false` keeps the row but not the rendered message, for a project
   * whose notifications carry personal data it would rather not store twice.
   */
  tracking: {
    enabled: true,
    body: true,
  },

  /**
   * **Alerts** (app/Ops/alerts.ts)
   *
   * Where infrastructure alerts go: alarms, budget thresholds, failed backups
   * and host resource checks. Mailed to `email` and posted to the Discord
   * channel behind `discord.webhookUrl`; both are set per environment.
   */
  alerts: {
    email: env.ALERTS_EMAIL || '',
    discord: { webhookUrl: env.ALERTS_DISCORD_WEBHOOK_URL || '' },
  },

  /**
   * **Customer Webhooks** (#86, app/Webhooks/customer.ts)
   *
   * The events a team's endpoints may subscribe to; anything else is refused
   * at subscription and at dispatch. Listeners in app/Listeners/Webhooks/
   * turn MapsHQ's internal events into these, the batch events (#142, #143)
   * included unless the job's `notify.webhook` is off.
   */
  webhooks: {
    events: {
      'apikey.rotated': { description: 'An API key was rotated; the old key works until previous_key_valid_until.' },
      'apikey.revoked': { description: 'An API key was revoked and stops working within 30 seconds.' },
      'apikey.rate_limited': { description: 'An API key hit its per-second rate limit (debounced to at most once per minute per key).' },
      'usage.threshold_reached': { description: 'A billing meter crossed a usage notice threshold (80% or 100% of the monthly allowance).' },
      'quota.exceeded': { description: 'A plan without overage used its whole monthly allowance of a meter; requests are refused until resets_at.' },
      'subscription.updated': { description: 'The team\'s plan, subscription status or end date changed.' },
      'payment.failed': { description: 'A renewal payment failed; next_attempt is null once retries have stopped.' },
      'batch.completed': { description: 'A batch geocoding job finished; its results are at result_url (GET with a secret key).' },
      'batch.failed': { description: 'A batch geocoding job stopped for good; refunded_rows rows it never ran went back to the allowance.' },
      'geofence.entered': { description: 'A tracked subject crossed from outside to inside an active geofence.' },
      'geofence.exited': { description: 'A tracked subject crossed from inside to outside an active geofence.' },
    },
    retentionDays: 30,
    maxAttempts: 8,
    disableAfterFailures: 30,
    timeoutMs: 10_000,
    async onEndpointDisabled(endpoint) {
      const { announceEndpointDisabled } = await import('../app/Webhooks/customer')
      await announceEndpointDisabled(endpoint)
    },
  },
} satisfies NotificationConfig
