/**
 * What a team's plan allows (#76): the one way MapsHQ reads a plan number.
 *
 * Plans live in `config/saas.ts`; the framework's `entitlements()`
 * (stacksjs/stacks#3561) picks the team's entitling subscription, or the Free
 * plan without one, and caches the answer per team (a subscription change made
 * through the framework invalidates it at once, #78). This turns it into the
 * shape the rate limiter (#74), quotas (#80), overage billing (#79) and the
 * usage endpoint (#83) read, so a limit changed in the config changes
 * enforcement everywhere.
 */

import { db } from '@stacksjs/database'
import { entitlements, findPlan } from '@stacksjs/payments'
import { dbMs } from '../Support/dbValues'
import { isInternalAccount } from '../Support/features'

/** The plan keys customers see in `GET /v1/usage`. Part of the API: never renamed. */
export type PlanKey = 'free' | 'pro' | 'business'

/** The billing units: typeahead sessions, standard requests, and permanent-storage geocoding requests (#144). */
export type BillingMeter = 'sessions' | 'requests' | 'geocode_permanent'

export interface MapsEntitlements {
  plan: PlanKey
  /**
   * `free` is a team with no subscription; `active` and `trialing` come from
   * Stripe, and `past_due` is a paid plan whose renewal is being retried: it
   * keeps its limits until Stripe gives up (#78).
   */
  status: 'active' | 'trialing' | 'past_due' | 'free'
  /** Included per billing period, active quota grants added; `null` is unlimited (and always for an internal account). */
  allowance: Record<BillingMeter, number | null>
  /** Of `allowance`, the units active quota grants add (#127); 0 without one. */
  granted: Record<BillingMeter, number>
  /** Requests per second for each API key. */
  ratePerSecond: number
  /** Team members, owners included. `null` is unlimited. */
  seats: number | null
  /** The largest page of a postcode's addresses (`include=addresses`, #156). */
  postcodeAddresses: number
  /** Maximum private overlay places per team/project (`null` is unlimited, #153). */
  overlayPlaces: number | null
  /** Maximum team-owned custom map styles (`null` is unlimited, #169). */
  customStyles: number | null
  /** Maximum active custom PMTiles extracts per team (`null` is unlimited, #171). */
  extracts: number | null
  /** Maximum zoom allowed for custom PMTiles extracts (#171). */
  extractMaxZoom: number
  /** Maximum elements (origins x destinations) per Matrix API call (#174). */
  matrixElementsPerRequest: number
  /** Maximum time contour (minutes) for Isochrone API (#175). */
  isochroneMaxMinutes: number
  /** Maximum distance contour (meters) for Isochrone API (#175). */
  isochroneMaxMeters: number
  /** Maximum GPS trace points per Map Matching request (#176). */
  matchPointsPerRequest: number
  /** Maximum stops per Route Optimization request (#177). */
  optimizeMaxStops: number
  /** Maximum points per Elevation API request (#178). */
  elevationPointsPerRequest: number
  /** Maximum customer GeoJSON datasets (#181). */
  datasets: number
  /** Maximum features per dataset (#181). */
  datasetFeatures: number
  /** Maximum total GeoJSON storage bytes across datasets (#181). */
  datasetBytes: number
  /** Maximum hosted customer tilesets (#182). */
  tilesets: number
  /** Maximum zoom for customer tilesets (#182). */
  tilesetMaxZoom: number
  /** Maximum tileset rebuilds per UTC day (#182). */
  tilesetRebuildsPerDay: number
  /** Maximum geofences per team (#183). */
  geofences: number
  /** Whether the Boundaries product downloads & tileset are enabled (#184). */
  boundariesProduct: boolean
  /** Enterprise SAML/OIDC SSO entitlement (#196). */
  sso: boolean
  /** Reseller & platform sub-accounts entitlement (#203). */
  subaccounts: boolean
  /** Dedicated single-customer instance entitlement (#198). */
  dedicatedInstances: boolean
  /** EU-only residency endpoint pinning entitlement (#200). */
  euResidency: boolean
  /** Published SLA tier (#197). */
  slaTier: 'standard' | 'pro' | 'business'
  /** Paid plans bill usage past the allowance; Free stops at it. Never for an internal account. */
  overage: boolean
  /**
   * One of our own apps (#113, the `internal-account` flag): metered as usual,
   * never capped by its plan, never invoiced for overage.
   */
  internal: boolean
  /** Paid plans may hide the "Powered by MapsHQ" badge; Free must show it. */
  unbranded: boolean
  /** Plans with `permanentGeocoding` may request storable results (`permanent=true`, #144). */
  permanentGeocoding: boolean
  /**
   * The plan's features from config/saas.ts (`unbranded`, `ipGeolocation`, `poiSearch`),
   * which `planFeature:` routes require (app/Middleware/RequirePlanFeature.ts).
   * Read it through `hasFeature`, which also opens every feature to an
   * internal account.
   */
  features: readonly string[]
  periodStart: Date | null
  periodEnd: Date | null
  /** The entitling subscription's row id; `null` on Free. Overage is billed to its customer (#79). */
  subscriptionId: number | null
}

/** A config/saas.ts plan without a limit the API depends on is a deploy-time mistake, not a free pass. */
export class PlanConfigError extends Error {
  override readonly name = 'PlanConfigError'
}

function required(limits: Record<string, number | null>, plan: string, name: string): number {
  const value = limits[name]
  if (typeof value !== 'number')
    throw new PlanConfigError(`config/saas.ts: plan "${plan}" needs a numeric "${name}" limit.`)
  return value
}

/**
 * The units a team's quota grants add to each meter right now (#127): grants
 * not revoked whose expiry is still ahead. `entitlementsFor` keeps the answer
 * as long as the team's entitlements, at most a minute, so a grant lapses on
 * its date without a job; granting or revoking one invalidates them.
 */
export async function activeGrants(teamId: number, at: Date = new Date()): Promise<Record<BillingMeter, number>> {
  return (await grantsOf(teamId, at)).units
}

/** `activeGrants`, and when the first grant it counted lapses (Infinity with none). */
async function grantsOf(teamId: number, at: Date): Promise<{ units: Record<BillingMeter, number>, until: number }> {
  const rows = await db.selectFrom('quota_grants')
    .select(['meter', 'amount', 'expires_at'])
    .where('team_id', '=', teamId)
    .whereNull('revoked_at')
    .execute() as Array<{ meter: string, amount: number | string, expires_at: unknown }>
  const units: Record<BillingMeter, number> = { sessions: 0, requests: 0, geocode_permanent: 0 }
  let until = Number.POSITIVE_INFINITY
  for (const row of rows) {
    const expires = grantTime(row.expires_at)
    if ((row.meter === 'sessions' || row.meter === 'requests' || row.meter === 'geocode_permanent') && expires > at.getTime()) {
      units[row.meter] += Number(row.amount)
      until = Math.min(until, expires)
    }
  }
  return { units, until }
}

/** A grant's stored expiry in ms (SQLite text or a PostgreSQL `Date`); 0 when unreadable, so it counts as lapsed. */
function grantTime(value: unknown): number {
  const t = dbMs(value)
  return Number.isNaN(t) ? 0 : t
}

interface TeamExtras {
  subAccount: { parent_team_id?: number | null, subaccount_quota?: number | null, subaccount_rate_per_second?: number | null } | undefined
  /** The subscription's pricing key, read only for a paid plan with overage. */
  pricingKey: string | null
  grants: Record<BillingMeter, number>
  /** When the first counted grant lapses, so a grant still ends on its date. */
  until: number
}

/**
 * What `entitlementsFor` reads beside the framework's entitlements, kept for
 * as long as the framework keeps the team's entitlements: keyed by that
 * object, so its 60-second lifetime and `invalidateEntitlements()` clear this
 * too, and never past the first grant's expiry. Read on every call, these
 * were three queries on every `/v1` request, which put the key middleware over
 * its 1 ms budget (#74) on PostgreSQL. Granting or revoking quota and changing
 * a sub-account's limits invalidate the team's entitlements, so this process
 * sees it at once and others within the minute, as with a plan change.
 */
const extrasOf = new WeakMap<object, Promise<TeamExtras>>()

/** The pricing key of the team's subscription, for a paid plan with overage; null otherwise. */
async function subscriptionPricingKey(granted: Awaited<ReturnType<typeof entitlements>>): Promise<string | null> {
  if (granted.subscriptionId === null || Object.keys(granted.plan?.overage ?? {}).length === 0)
    return null
  const row = await db.selectFrom('subscriptions').select(['plan']).where('id', '=', granted.subscriptionId).executeTakeFirst() as { plan: string | null } | undefined
  return row?.plan ?? null
}

async function teamExtras(granted: Awaited<ReturnType<typeof entitlements>>, teamId: number): Promise<TeamExtras> {
  const kept = extrasOf.get(granted)
  if (kept) {
    const extras = await kept.catch(() => null)
    if (extras && extras.until > Date.now())
      return extras
  }
  const read = (async (): Promise<TeamExtras> => {
    const at = new Date()
    const [subAccount, pricingKey, grants] = await Promise.all([
      (async () => await db.selectFrom('teams')
        .select(['parent_team_id', 'subaccount_quota', 'subaccount_rate_per_second'])
        .where('id', '=', teamId)
        .executeTakeFirst() as TeamExtras['subAccount'])(),
      subscriptionPricingKey(granted),
      grantsOf(teamId, at),
    ])
    return { subAccount, pricingKey, grants: grants.units, until: grants.until }
  })()
  extrasOf.set(granted, read)
  // A failed read is not kept: the next call tries again.
  read.catch(() => extrasOf.delete(granted))
  return await read
}

/** The entitlements of a team, typed. A team with no subscription is on Free. */
export async function entitlementsFor(team: { id: number | string } | number | string): Promise<MapsEntitlements> {
  const id = typeof team === 'object' ? team.id : team
  const numericId = Number(id)

  const granted = await entitlements({ type: 'team', id })
  const extras = Number.isFinite(numericId) ? await teamExtras(granted, numericId) : undefined

  // Reseller & platform sub-accounts (#203): inherit parent team's plan ceiling
  // and enforce the sub-account's assigned monthly quota & rate-per-second cap.
  const subRow = extras?.subAccount

  if (subRow?.parent_team_id && Number(subRow.parent_team_id) !== numericId) {
    const parentEnt = await entitlementsFor(Number(subRow.parent_team_id))
    const subQuota = subRow.subaccount_quota !== null && subRow.subaccount_quota !== undefined ? Number(subRow.subaccount_quota) : null
    const subRps = subRow.subaccount_rate_per_second !== null && subRow.subaccount_rate_per_second !== undefined ? Number(subRow.subaccount_rate_per_second) : null
    const clampedRequests = subQuota !== null
      ? (parentEnt.allowance.requests === null ? subQuota : Math.min(parentEnt.allowance.requests, subQuota))
      : parentEnt.allowance.requests
    const clampedRps = subRps !== null && subRps > 0
      ? Math.min(parentEnt.ratePerSecond, subRps)
      : parentEnt.ratePerSecond
    return {
      ...parentEnt,
      allowance: {
        ...parentEnt.allowance,
        requests: clampedRequests,
      },
      ratePerSecond: clampedRps,
      subaccounts: false,
      overage: false,
    }
  }

  if (!granted.plan || !granted.planKey)
    throw new PlanConfigError('config/saas.ts has no plan marked free, so a team without a subscription has no plan.')
  const plan = granted.planKey as PlanKey
  const limits = granted.limits
  let hasOverage = Object.keys(granted.plan.overage ?? {}).length > 0
  if (hasOverage && granted.subscriptionId !== null) {
    // Stripe only attaches metered overage prices to monthly subscriptions;
    // yearly plans enforce a hard monthly allowance cap instead of granting
    // unlimited unbilled overage.
    const pricingKey = extras?.pricingKey ?? null
    const entry = pricingKey ? findPlan(pricingKey)?.pricing?.find(p => p.key === pricingKey) : undefined
    if (entry?.interval === 'year')
      hasOverage = false
  }
  const extra = extras?.grants ?? await activeGrants(numericId)
  const internal = await isInternalAccount(numericId)
  const withGrant = (meter: BillingMeter): number | null => internal || limits[meter] === null ? null : required(limits, plan, meter) + extra[meter]
  return {
    plan,
    status: granted.status === 'none' ? 'free' : granted.status,
    allowance: {
      sessions: withGrant('sessions'),
      requests: withGrant('requests'),
      geocode_permanent: internal || limits.geocode_permanent === null ? null : (typeof limits.geocode_permanent === 'number' ? limits.geocode_permanent : 0) + extra.geocode_permanent,
    },
    granted: extra,
    ratePerSecond: required(limits, plan, 'ratePerSecond'),
    seats: limits.seats === null ? null : required(limits, plan, 'seats'),
    postcodeAddresses: required(limits, plan, 'postcodeAddresses'),
    overlayPlaces: internal || limits.overlayPlaces === null ? null : (typeof limits.overlayPlaces === 'number' ? limits.overlayPlaces : 0),
    customStyles: internal || limits.customStyles === null ? null : (typeof limits.customStyles === 'number' ? limits.customStyles : 0),
    extracts: internal || limits.extracts === null ? null : (typeof limits.extracts === 'number' ? limits.extracts : 0),
    extractMaxZoom: internal ? 14 : (typeof limits.extractMaxZoom === 'number' ? limits.extractMaxZoom : 10),
    matrixElementsPerRequest: internal ? 2_500 : (typeof limits.matrixElementsPerRequest === 'number' ? limits.matrixElementsPerRequest : 25),
    isochroneMaxMinutes: internal ? 120 : (typeof limits.isochroneMaxMinutes === 'number' ? limits.isochroneMaxMinutes : 30),
    isochroneMaxMeters: internal ? 100_000 : (typeof limits.isochroneMaxMeters === 'number' ? limits.isochroneMaxMeters : 25_000),
    matchPointsPerRequest: internal ? 2_000 : (typeof limits.matchPointsPerRequest === 'number' ? limits.matchPointsPerRequest : 100),
    optimizeMaxStops: internal ? 25 : (typeof limits.optimizeMaxStops === 'number' ? limits.optimizeMaxStops : 10),
    elevationPointsPerRequest: internal ? 2_000 : (typeof limits.elevationPointsPerRequest === 'number' ? limits.elevationPointsPerRequest : 100),
    datasets: internal ? 200 : (typeof limits.datasets === 'number' ? limits.datasets : 3),
    datasetFeatures: internal ? 500_000 : (typeof limits.datasetFeatures === 'number' ? limits.datasetFeatures : 5_000),
    datasetBytes: internal ? 2_147_483_648 : (typeof limits.datasetBytes === 'number' ? limits.datasetBytes : 10_485_760),
    tilesets: internal ? 100 : (typeof limits.tilesets === 'number' ? limits.tilesets : 2),
    tilesetMaxZoom: internal ? 16 : (typeof limits.tilesetMaxZoom === 'number' ? limits.tilesetMaxZoom : 12),
    tilesetRebuildsPerDay: internal ? 100 : (typeof limits.tilesetRebuildsPerDay === 'number' ? limits.tilesetRebuildsPerDay : 5),
    geofences: internal ? 2_500 : (typeof limits.geofences === 'number' ? limits.geofences : 10),
    boundariesProduct: internal || granted.features.includes('boundariesProduct'),
    sso: internal || granted.features.includes('sso'),
    subaccounts: internal || granted.features.includes('subaccounts'),
    dedicatedInstances: internal || granted.features.includes('dedicatedInstances'),
    euResidency: internal || granted.features.includes('euResidency'),
    slaTier: plan === 'business' ? 'business' : (plan === 'pro' ? 'pro' : 'standard'),
    overage: hasOverage && !internal,
    internal,
    unbranded: granted.features.includes('unbranded'),
    permanentGeocoding: internal || granted.features.includes('permanentGeocoding'),
    features: [...granted.features],
    periodStart: granted.periodStart,
    periodEnd: granted.periodEnd,
    subscriptionId: granted.subscriptionId,
  }
}

/** Whether a team may use a plan feature: its plan includes it, or it is one of our own apps (#113). */
export function hasFeature(granted: Pick<MapsEntitlements, 'features' | 'internal'>, feature: string): boolean {
  return granted.internal || granted.features.includes(feature)
}
