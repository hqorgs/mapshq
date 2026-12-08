/**
 * Who may search points of interest (#145). They are served only when the
 * active release carries them (`config.mapshq.poi.enabled`), and only to plans
 * with the `poiSearch` feature in config/saas.ts (an internal account has every
 * feature). `types=poi` or `categories=` from any other plan is refused before metering
 * (app/Middleware/EnsurePoiEntitlement.ts); a request without `types` gets them
 * only when `poi.inDefaultTypes` is set and the plan includes them.
 */

import type { MapsEntitlements } from '../Billing/entitlements'
import type { ResultType } from './params'
import { config } from '@stacksjs/config'
import { hasFeature } from '../Billing/entitlements'
import { RESULT_TYPES } from './params'

/** The config/saas.ts plan feature that opens points of interest. */
export const POI_FEATURE = 'poiSearch'

/** Whether a request's team may search points of interest; false without a key context. */
export function poiEntitled(granted: Pick<MapsEntitlements, 'features' | 'internal'> | undefined): boolean {
  return !!granted && hasFeature(granted, POI_FEATURE)
}

/**
 * Whether a request asks for points of interest, from its parameters as sent:
 * `types` names them (`types=poi,address`), or `categories` filters on them
 * (#151), which implies `types=poi`.
 */
export function asksForPois(types: unknown, categories?: unknown): boolean {
  if (typeof categories === 'string' && categories.trim() !== '')
    return true
  return typeof types === 'string' && types.split(',').some(t => t.trim().toLowerCase() === 'poi')
}

/** Whether a request retrieves a point of interest by id (`/v1/retrieve/mhq:poi:<n>`, encoded or not). */
export function retrievesPoi(url: string): boolean {
  const path = url.split('?')[0] ?? ''
  const at = path.indexOf('/v1/retrieve/')
  if (at === -1)
    return false
  let id = path.slice(at + '/v1/retrieve/'.length)
  try {
    id = decodeURIComponent(id)
  }
  catch {
    return false
  }
  return id.startsWith('mhq:poi:')
}

/**
 * The types a request searches: as sent, or, without `types`, every type
 * including points of interest when they are in the default for this team.
 * Resolved before the result cache keys the request, so two teams that differ
 * only in plan never share a cached answer.
 */
export function effectiveTypes(
  types: ResultType[] | undefined,
  granted: Pick<MapsEntitlements, 'features' | 'internal'> | undefined,
  poi: { enabled: boolean, inDefaultTypes: boolean } = config.mapshq.poi,
): ResultType[] | undefined {
  if (types || !poi.enabled || !poi.inDefaultTypes || !poiEntitled(granted))
    return types
  return [...RESULT_TYPES]
}
