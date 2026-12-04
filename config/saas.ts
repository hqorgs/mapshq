import type { SaasConfig } from '@stacksjs/types'

/**
 * **Plans, prices and allowances** (#76), as decided in ADR 0005 (#13).
 *
 * This file is the only place a plan number lives: `app/Billing/entitlements.ts`
 * reads it through the framework's `entitlements()` (stacksjs/stacks#3561),
 * and the rate limiter, quotas (#80), overage billing (#79), the usage
 * endpoint (#83) and the pricing page (#116) read that.
 *
 * Billing units: **sessions** are typeahead sessions (up to 50 suggests and one
 * retrieve sharing a token, #54); **requests** are search, reverse, verify and
 * each batch row. Plan keys (`free`, `pro`, `business`) are part of the API:
 * they appear in `GET /v1/usage`.
 *
 * Prices are in cents. Overage is metered per unit, so $1.50 per 1,000
 * sessions is `0.15` a session (stacksjs/stacks fractional unit amounts).
 * `buddy stripe:setup` creates the products, prices and billing meters and is
 * safe to re-run.
 */
export default {
  billing: {
    // Subscriptions belong to a team, never to the user who paid (#69).
    owner: 'team',
  },

  plans: [
    {
      key: 'free',
      free: true,
      productName: 'MapsHQ Free',
      description: 'Address autocomplete and geocoding for side projects, with MapsHQ attribution.',
      pricing: [],
      // A hard cap: past these the API answers 429 with an upgrade link (#80).
      limits: { sessions: 10_000, requests: 10_000, ratePerSecond: 10, seats: 1 },
      features: [],
    },
    {
      key: 'pro',
      productName: 'MapsHQ Pro',
      description: 'For production apps: higher allowances, overage instead of a cap, no attribution badge.',
      pricing: [
        { key: 'mapshq_pro_monthly', price: 2900, interval: 'month', currency: 'usd' },
        { key: 'mapshq_pro_yearly', price: 29000, interval: 'year', currency: 'usd' },
        // $1.50 per 1,000 sessions and $0.75 per 1,000 requests past the allowance.
        { key: 'mapshq_pro_sessions_overage', price: 0.15, interval: 'month', currency: 'usd', meter: 'mapshq_sessions' },
        { key: 'mapshq_pro_requests_overage', price: 0.075, interval: 'month', currency: 'usd', meter: 'mapshq_requests' },
      ],
      limits: { sessions: 100_000, requests: 100_000, ratePerSecond: 50, seats: 5 },
      overage: {
        sessions: { meter: 'mapshq_sessions', priceKey: 'mapshq_pro_sessions_overage' },
        requests: { meter: 'mapshq_requests', priceKey: 'mapshq_pro_requests_overage' },
      },
      features: ['unbranded'],
    },
    {
      key: 'business',
      productName: 'MapsHQ Business',
      description: 'For high-volume products and teams: the largest allowances and lowest overage rates.',
      pricing: [
        { key: 'mapshq_business_monthly', price: 19900, interval: 'month', currency: 'usd' },
        { key: 'mapshq_business_yearly', price: 199000, interval: 'year', currency: 'usd' },
        // $1.00 per 1,000 sessions and $0.50 per 1,000 requests past the allowance.
        { key: 'mapshq_business_sessions_overage', price: 0.1, interval: 'month', currency: 'usd', meter: 'mapshq_sessions' },
        { key: 'mapshq_business_requests_overage', price: 0.05, interval: 'month', currency: 'usd', meter: 'mapshq_requests' },
      ],
      limits: { sessions: 1_000_000, requests: 1_000_000, ratePerSecond: 200, seats: 20 },
      overage: {
        sessions: { meter: 'mapshq_sessions', priceKey: 'mapshq_business_sessions_overage' },
        requests: { meter: 'mapshq_requests', priceKey: 'mapshq_business_requests_overage' },
      },
      features: ['unbranded'],
    },
  ],

  currencies: ['usd'],
  coupons: [],
} satisfies SaasConfig
