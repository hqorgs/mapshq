/**
 * What the dashboard calls each meter (#121, #123): one list, read by the
 * overview, usage and billing pages through their server scripts, so a meter
 * added to `ENDPOINT_METERS` cannot be left out of a page. The records are
 * typed by the meter unions, so a new meter without a label does not compile.
 */

import type { BillingMeter } from './entitlements'
import type { EndpointMeter } from './meter'
import { BILLING_METER_OF, ENDPOINT_METERS } from './meter'

/** The billing meters, as the plan, the bill and the usage cards name them. */
export const BILLING_METER_LABELS: Readonly<Record<BillingMeter, string>> = Object.freeze({
  sessions: 'Sessions',
  requests: 'Requests',
  geocode_permanent: 'Permanent geocoding requests',
})

/** How a unit of each billing meter reads in a "billed as" column. */
const BILLED_AS: Readonly<Record<BillingMeter, string>> = Object.freeze({
  sessions: 'Sessions',
  requests: 'Requests',
  geocode_permanent: 'Permanent requests',
})

/** Each endpoint meter, as the usage breakdown and its filter name it. */
const ENDPOINT_LABELS: Readonly<Record<EndpointMeter, string>> = Object.freeze({
  suggest_sessions: 'Typeahead sessions',
  geocode_requests: 'Geocoding',
  geocode_permanent: 'Permanent geocoding',
  reverse_requests: 'Reverse geocoding',
  verify_requests: 'Address verification',
  batch_rows: 'Batch rows',
  postcode_requests: 'Postcode lookups',
  timezone_requests: 'Timezone lookups',
  boundary_requests: 'Boundary lookups',
  tilequery_requests: 'Tilequery',
  static_maps: 'Static maps',
  directions: 'Directions',
  matrix_elements: 'Matrix elements',
  isochrone_contours: 'Isochrone contours',
  match: 'Map matching',
  optimize_stops: 'Route optimization stops',
  elevation: 'Elevation',
  navigation: 'Navigation sessions',
  geofence_evaluations: 'Geofence evaluations',
  ip_requests: 'IP geolocation',
})

export interface EndpointOption {
  value: EndpointMeter
  label: string
  /** The billing meter the endpoint counts against, as a reader sees it. */
  billedAs: string
  /** That billing meter itself, for adding endpoints up by what they bill. */
  billing: BillingMeter
}

/** Every endpoint meter in `ENDPOINT_METERS` order, labelled. */
export const ENDPOINT_OPTIONS: readonly EndpointOption[] = Object.freeze(ENDPOINT_METERS.map(meter => ({
  value: meter,
  label: ENDPOINT_LABELS[meter],
  billedAs: BILLED_AS[BILLING_METER_OF[meter]],
  billing: BILLING_METER_OF[meter],
})))
