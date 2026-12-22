/**
 * Holds `@mapshq/sdk`'s response types to the types the server builds its
 * answers from: a field renamed, dropped or retyped on the server without the
 * SDK fails `bun run typecheck:packages`. Never run; only compiled.
 */

import type { MeterUsageReport, TileUsageReport, UsageReportBody } from '../../app/Billing/usage'
import type { BatchJobView } from '../../app/Search/batch'
import type { Boundary as ServerBoundary } from '../../app/Search/Lookup/BoundaryLookup'
import type { PostcodeAddresses } from '../../app/Search/postcodes'
import type { MapsHqResult, ResultAccuracy, ResultEnvelope, ResultPlaceType } from '../../app/Search/types'
import type { DeliverabilityReport as ServerDeliverability, VerifiedAddress as ServerVerified } from '../../app/Search/verify'
import type { ElevationProfileResult } from '../../app/Support/Routing/elevation'
import type { MapMatchResponse } from '../../app/Support/Routing/engine'
import type { OptimizeSolution } from '../../app/Support/Routing/optimize'
import type {
  BatchJobResponse,
  Boundary,
  DeliverabilityReport,
  ElevationProfileResponse,
  MatchResponse,
  OptimizeResponse,
  Place,
  PlacesResponse,
  PlaceType,
  PostcodeResponse,
  UsageMeter,
  UsageResponse,
  VerifiedAddress,
} from '../../packages/sdk/src/index'

/** Compiles only when every `Server` value is a valid `Sdk` value. */
type Answers<Sdk, Server extends Sdk> = [Sdk, Server]

/** Compiles only when the SDK names no field the server lacks. */
type KnownKeys<Sdk, Server, Extra extends string = never> = Exclude<keyof Sdk, keyof Server | Extra> extends never ? true : never
type Yes<T extends true> = T

/** A ts-maps result as JSON carries it: `center` always `{ lat, lng }`, `bbox` four numbers. */
type Wire = Omit<MapsHqResult, 'center'> & { center: { lat: number, lng: number } }

export type Contract = [
  Answers<Place, Wire>,
  Answers<PlacesResponse, Omit<ResultEnvelope, 'results'> & { results: Wire[] }>,
  Answers<PlaceType, ResultPlaceType>,
  Answers<ResultPlaceType, PlaceType>,
  Answers<string, ResultAccuracy>,
  Answers<VerifiedAddress, ServerVerified>,
  Answers<DeliverabilityReport, ServerDeliverability>,
  Answers<Boundary, ServerBoundary>,
  Answers<BatchJobResponse, BatchJobView>,
  Answers<UsageMeter, MeterUsageReport>,
  Answers<UsageResponse, UsageReportBody>,
  Answers<UsageResponse['tiles'], TileUsageReport>,
  Answers<Omit<ElevationProfileResponse, 'mode' | 'model' | 'source' | 'elevations' | 'attribution'>, ElevationProfileResult>,
  Answers<Omit<MatchResponse, 'profile' | 'attribution'>, MapMatchResponse>,
  Answers<Pick<OptimizeResponse, 'legs' | 'solver'>, Pick<OptimizeSolution, 'legs' | 'solver'>>,
  Answers<Omit<NonNullable<PostcodeResponse['addresses']>, 'results'>, Omit<PostcodeAddresses, 'results'>>,

  Yes<KnownKeys<Place, MapsHqResult>>,
  Yes<KnownKeys<PlacesResponse, ResultEnvelope>>,
  Yes<KnownKeys<VerifiedAddress, ServerVerified>>,
  Yes<KnownKeys<DeliverabilityReport, ServerDeliverability>>,
  Yes<KnownKeys<Boundary, ServerBoundary>>,
  Yes<KnownKeys<BatchJobResponse, BatchJobView, 'storage'>>,
  Yes<KnownKeys<UsageMeter, MeterUsageReport>>,
  Yes<KnownKeys<UsageResponse, UsageReportBody>>,
]
