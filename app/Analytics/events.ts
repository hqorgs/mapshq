/**
 * Product events (#103): the few server-side facts that describe the
 * signup-to-first-request funnel, sent to AnalyticsHQ through the framework's
 * `trackAnalyticsHqEvent` (config/analytics.ts names the site and the
 * environments that send).
 *
 * Every event is a count. None carries an identifier of a person, team, key or
 * request, and none carries query text, an address, an email or a key: a
 * property is sent only when this file allows it for that event, and only with
 * one of the values listed for it. Anything else is dropped before it leaves
 * the process, so a caller cannot widen what is sent by passing more.
 *
 * The funnel's first step, reaching the sign-up form, is the `/register`
 * pageview the page tag records; it needs no event of its own. Before it, a
 * visitor may try the home page's demo: `demo_query` counts the sessions that
 * start on its key (app/Analytics/demo-query.ts).
 */

import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { trackAnalyticsHqEvent } from '@stacksjs/analytics'
import { ENDPOINT_METERS } from '../Models/UsageDaily'

const PLANS = ['free', 'pro', 'business'] as const
const KEY_KINDS = ['publishable', 'secret'] as const

/** Each event and the properties it may carry, with every value a property may take. */
export const PRODUCT_EVENTS = {
  signup_completed: {},
  key_created: { kind: KEY_KINDS },
  first_request: { endpoint: ENDPOINT_METERS },
  upgrade_started: { plan: PLANS },
  upgrade_completed: { plan: PLANS, from: PLANS },
  // A session of the home page's live demo (#115), never its text.
  demo_query: {},
} as const satisfies Record<string, Record<string, readonly string[]>>

export type ProductEvent = keyof typeof PRODUCT_EVENTS

type EventProperties<E extends ProductEvent> = {
  [P in keyof typeof PRODUCT_EVENTS[E]]?: string | null
}

/**
 * The properties of `event` that may be sent: allowed names with allowed
 * values. Unknown names, values outside the list and empty values are dropped.
 */
export function allowedProperties<E extends ProductEvent>(event: E, properties: EventProperties<E> = {}): Record<string, string> {
  const allowed = PRODUCT_EVENTS[event] as Record<string, readonly string[]>
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(properties as Record<string, unknown>)) {
    const values = allowed[name]
    if (values && typeof value === 'string' && values.includes(value))
      out[name] = value
  }
  return out
}

type Sender = typeof trackAnalyticsHqEvent
let sender: Sender = trackAnalyticsHqEvent

/** Replace how events are sent; returns the previous sender. For tests. */
export function setProductEventSender(next: Sender): Sender {
  const previous = sender
  sender = next
  return previous
}

/**
 * Send `event` to AnalyticsHQ. Never throws and never delays its caller's
 * answer for long: a failure is logged as a warning and the event is lost,
 * which a count can afford. It must be a warning: production does not keep debug
 * lines, and no event had ever arrived before anybody noticed. Nothing is sent outside the environments
 * config/analytics.ts lists, or when no site id is configured.
 */
export async function trackProductEvent<E extends ProductEvent>(event: E, properties?: EventProperties<E>): Promise<boolean> {
  const analytics = config.analytics as { driver?: string, environments?: readonly string[], drivers?: { analyticshq?: { siteId?: string } } } | undefined
  if (analytics?.driver !== 'analyticshq')
    return false
  const siteId = analytics.drivers?.analyticshq?.siteId ?? ''
  if (!siteId)
    return false
  const props = allowedProperties(event, properties)
  try {
    const result = await sender(
      { siteId, event, ...(Object.keys(props).length > 0 ? { properties: props } : {}) },
      { environments: analytics.environments, timeoutMs: 2000 },
    )
    if (!result.sent && result.reason !== 'environment_excluded')
      log.warn(`[analytics] ${event} not sent: ${result.reason ?? result.status ?? 'unknown'}`)
    return result.sent
  }
  catch (error) {
    log.warn(`[analytics] ${event} not sent: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

type Plan = typeof PLANS[number]
const RANK: Record<Plan, number> = { free: 0, pro: 1, business: 2 }
/** Statuses under which a subscription's plan is in force; `past_due` keeps it while Stripe retries. */
const IN_FORCE = new Set(['active', 'trialing', 'past_due'])

/**
 * The plan a team just upgraded to, from a `subscription:updated` change, or
 * null when the change is not an upgrade. An upgrade is a paid plan coming into
 * force above the plan in force before: a first checkout completing
 * (`incomplete` → `active`), a return after cancelling, or a move from Pro to
 * Business. A payment recovering on the same plan (`past_due` → `active`) is not.
 */
export function upgradeOf(change: { status: string, plan: Plan | null, previousStatus: string | null, previousPlan: Plan | null }): { plan: Plan, from: Plan } | null {
  if (!change.plan || !IN_FORCE.has(change.status) || RANK[change.plan] === 0)
    return null
  const from: Plan = change.previousPlan && change.previousStatus && IN_FORCE.has(change.previousStatus) ? change.previousPlan : 'free'
  return RANK[change.plan] > RANK[from] ? { plan: change.plan, from } : null
}
