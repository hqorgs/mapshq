import type { CorsConfig } from '@stacksjs/types'

/**
 * CORS policy for MapsHQ's public `/v1` API (browser apps using publishable
 * keys) and API routes.
 *
 * Publishable keys restrict callers by `Origin` inside `RequireMapsKey`, so
 * CORS allows browser preflights carrying `X-MapsHQ-Key` and exposes every
 * operational/rate-limit header `ts-maps` reads.
 */
export default {
  origin: '*',
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Accept',
    'X-Requested-With',
    'X-MapsHQ-Key',
    'X-Request-Id',
    'Idempotency-Key',
  ],
  exposedHeaders: [
    'X-Request-Id',
    'Idempotency-Replayed',
    'Retry-After',
    'RateLimit-Limit',
    'RateLimit-Remaining',
    'RateLimit-Reset',
    'X-HQ-Usage',
    'X-MapsHQ-Release',
    'X-MapsHQ-Cache',
    'X-MapsHQ-Degraded',
    'X-MapsHQ-Billable',
    'X-MapsHQ-Access',
    'X-MapsHQ-Session',
    'X-MapsHQ-Current-Id',
    'X-MapsHQ-Precision',
    'X-MapsHQ-Style-Version',
    'Server-Timing',
    'Content-Length',
    'ETag',
  ],
  credentials: false,
  maxAge: 86_400,
} satisfies CorsConfig
