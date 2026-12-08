import type { AnalyticsConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

/**
 * AnalyticsHQ is Stacks' first-party analytics driver. Set `ANALYTICSHQ_SITE_ID`
 * to the site id from your AnalyticsHQ app to enable it. An empty site id emits
 * no tracking tags and no product events.
 *
 * The page tag (#103) sets no cookies and honours Do Not Track. The server adds
 * it to every page except the ones below, whose paths carry a one-time secret
 * (a reset token, a connect code) or are staff-only. Marketing, docs and the
 * dashboard are told apart in AnalyticsHQ by path: `/docs/**`, `/dashboard/**`
 * and the rest.
 *
 * Product events (app/Analytics/events.ts) are sent from the server, only in
 * the environments listed here, and carry no identifiers.
 */
export default {
  driver: 'analyticshq',
  environments: ['production', 'staging'],

  injectHead: true,
  injectHeadExcept: [
    '/password/reset/**',
    '/auth/**',
    '/verify-email/**',
    '/email/verify/**',
    '/invitations/**',
    '/cli/**',
    '/admin/**',
  ],

  drivers: {
    analyticshq: {
      siteId: env.ANALYTICSHQ_SITE_ID || '',
      respectDnt: true,
    },
  },
} satisfies AnalyticsConfig
