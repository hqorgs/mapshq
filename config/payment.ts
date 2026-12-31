import type { PaymentConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

/**
 * Payment configuration: MapsHQ bills subscriptions and overage via Stripe.
 */
export default {
  driver: 'stripe',

  stripe: {
    publishableKey: env.STRIPE_PUBLISHABLE_KEY || '',
    secretKey: env.STRIPE_SECRET_KEY || '',
    // Verifies the account's webhook deliveries (checkout, subscriptions,
    // invoices) - the signing secret of the endpoint in your Stripe dashboard.
    webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
  },
} satisfies PaymentConfig
