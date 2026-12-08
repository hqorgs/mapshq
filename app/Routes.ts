import type { RouteRegistry } from '@stacksjs/router'

/**
 * Route Registry
 *
 * The key becomes the URL prefix: `routes/api.ts` answers under `/api`
 * (dashboard and account routes), `routes/v1.ts` under `/v1` (the public
 * API, ADR 0004). See DEPLOY.md for how `api.mapshq.org` maps onto them.
 *
 * @see https://docs.stacksjs.com/routing
 */
export type { RouteDefinition, RouteRegistry } from '@stacksjs/router'

export default {
  // The HQ connect and usage endpoints (#109) at the exact paths HQ clients call.
  hq: { path: 'hq', prefix: '' },
  api: 'api',
  v1: 'v1',
  compat: 'compat',
  integrations: 'integrations',
} satisfies RouteRegistry
