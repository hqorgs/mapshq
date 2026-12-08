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
/**
 * Stripe Tax's product tax code for every paid plan: software as a service for
 * business use. MapsHQ sells API access to businesses, which is what decides
 * the rate (and reverse charge) per jurisdiction once Stripe Tax is on
 * (`config/mapshq.ts` `billing.automaticTax`, DEPLOY.md).
 */
const SAAS_TAX_CODE = 'txcd_10103001'

export default {
  billing: {
    // Subscriptions belong to a team, never to the user who paid (#69).
    owner: 'team',
  },

  // A team whose renewal fails keeps its plan while Stripe retries the charge,
  // and drops to Free when Stripe gives up (#78, #80).
  pastDueEntitles: true,

  plans: [
    {
      key: 'free',
      free: true,
      productName: 'MapsHQ Free',
      description: 'Address autocomplete and geocoding for side projects, with MapsHQ attribution.',
      pricing: [],
      // A hard cap: past these the API answers 429 with an upgrade link (#80).
      limits: { sessions: 10_000, requests: 10_000, geocode_permanent: 0, ratePerSecond: 10, seats: 1, postcodeAddresses: 25, overlayPlaces: 100, customStyles: 2, extracts: 1, extractMaxZoom: 10, matrixElementsPerRequest: 25, isochroneMaxMinutes: 30, isochroneMaxMeters: 25_000, matchPointsPerRequest: 100, optimizeMaxStops: 10, elevationPointsPerRequest: 100, datasets: 3, datasetFeatures: 5_000, datasetBytes: 10_485_760, tilesets: 2, tilesetMaxZoom: 12, tilesetRebuildsPerDay: 5, geofences: 10 },
      features: [],
    },
    {
      key: 'pro',
      productName: 'MapsHQ Pro',
      taxCode: SAAS_TAX_CODE,
      description: 'For production apps: higher allowances, overage instead of a cap, no attribution badge.',
      pricing: [
        { key: 'mapshq_pro_monthly', price: 2900, interval: 'month', currency: 'usd' },
        { key: 'mapshq_pro_yearly', price: 29000, interval: 'year', currency: 'usd' },
        // $1.50 per 1,000 sessions, $0.75 per 1,000 requests and $3.00 per 1,000 permanent requests past the allowance.
        { key: 'mapshq_pro_sessions_overage', price: 0.15, interval: 'month', currency: 'usd', meter: 'mapshq_sessions' },
        { key: 'mapshq_pro_requests_overage', price: 0.075, interval: 'month', currency: 'usd', meter: 'mapshq_requests' },
        { key: 'mapshq_pro_permanent_overage', price: 0.3, interval: 'month', currency: 'usd', meter: 'mapshq_geocode_permanent' },
      ],
      limits: { sessions: 100_000, requests: 100_000, geocode_permanent: 10_000, ratePerSecond: 50, seats: 5, postcodeAddresses: 100, overlayPlaces: 5_000, customStyles: 25, extracts: 10, extractMaxZoom: 14, matrixElementsPerRequest: 625, isochroneMaxMinutes: 60, isochroneMaxMeters: 50_000, matchPointsPerRequest: 500, optimizeMaxStops: 25, elevationPointsPerRequest: 500, datasets: 25, datasetFeatures: 100_000, datasetBytes: 268_435_456, tilesets: 20, tilesetMaxZoom: 15, tilesetRebuildsPerDay: 25, geofences: 250 },
      overage: {
        sessions: { meter: 'mapshq_sessions', priceKey: 'mapshq_pro_sessions_overage' },
        requests: { meter: 'mapshq_requests', priceKey: 'mapshq_pro_requests_overage' },
        geocode_permanent: { meter: 'mapshq_geocode_permanent', priceKey: 'mapshq_pro_permanent_overage' },
      },
      // `ipGeolocation`: GET /v1/ip (#157). `poiSearch`: points of interest, `types=poi` and `categories=` (#145, #151).
      features: ['unbranded', 'permanentGeocoding', 'boundariesProduct', 'ipGeolocation', 'poiSearch'],
    },
    {
      key: 'business',
      productName: 'MapsHQ Business',
      taxCode: SAAS_TAX_CODE,
      description: 'For high-volume products and teams: the largest allowances and lowest overage rates.',
      pricing: [
        { key: 'mapshq_business_monthly', price: 19900, interval: 'month', currency: 'usd' },
        { key: 'mapshq_business_yearly', price: 199000, interval: 'year', currency: 'usd' },
        // $1.00 per 1,000 sessions, $0.50 per 1,000 requests and $2.00 per 1,000 permanent requests past the allowance.
        { key: 'mapshq_business_sessions_overage', price: 0.1, interval: 'month', currency: 'usd', meter: 'mapshq_sessions' },
        { key: 'mapshq_business_requests_overage', price: 0.05, interval: 'month', currency: 'usd', meter: 'mapshq_requests' },
        { key: 'mapshq_business_permanent_overage', price: 0.2, interval: 'month', currency: 'usd', meter: 'mapshq_geocode_permanent' },
      ],
      limits: { sessions: 1_000_000, requests: 1_000_000, geocode_permanent: 100_000, ratePerSecond: 200, seats: 20, postcodeAddresses: 500, overlayPlaces: 50_000, customStyles: 200, extracts: 50, extractMaxZoom: 14, matrixElementsPerRequest: 2_500, isochroneMaxMinutes: 120, isochroneMaxMeters: 100_000, matchPointsPerRequest: 2_000, optimizeMaxStops: 25, elevationPointsPerRequest: 2_000, datasets: 200, datasetFeatures: 500_000, datasetBytes: 2_147_483_648, tilesets: 100, tilesetMaxZoom: 16, tilesetRebuildsPerDay: 100, geofences: 2_500 },
      overage: {
        sessions: { meter: 'mapshq_sessions', priceKey: 'mapshq_business_sessions_overage' },
        requests: { meter: 'mapshq_requests', priceKey: 'mapshq_business_requests_overage' },
        geocode_permanent: { meter: 'mapshq_geocode_permanent', priceKey: 'mapshq_business_permanent_overage' },
      },
      // `ipGeolocation`: GET /v1/ip (#157). `poiSearch`: points of interest, `types=poi` and `categories=` (#145, #151).
      features: ['unbranded', 'permanentGeocoding', 'boundariesProduct', 'sso', 'subaccounts', 'dedicatedInstances', 'euResidency', 'ipGeolocation', 'poiSearch'],
    },
  ],

  // The Stripe customer portal (#82), kept in step by `buddy stripe:setup`:
  // payment methods, billing details (with VAT/tax ids, which reverse-charge
  // invoices need) and invoice history. Plan changes stay in MapsHQ's own
  // POST /api/billing/plan, which carries the plan's overage prices with it;
  // cancelling stops renewal at the period's end, as POST /api/billing/cancel does.
  portal: {
    headline: 'MapsHQ billing',
    customerUpdate: ['email', 'name', 'address', 'tax_id'],
    invoiceHistory: true,
    paymentMethodUpdate: true,
    cancel: 'at_period_end',
    subscriptionUpdate: false,
    privacyPolicyUrl: 'https://mapshq.org/legal/privacy',
    termsOfServiceUrl: 'https://mapshq.org/legal/terms',
    returnUrl: 'https://mapshq.org/dashboard/billing',
  },

  currencies: ['usd'],
  coupons: [],
} satisfies SaasConfig
