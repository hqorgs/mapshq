/**
 * Result types shared with ts-maps (#52). `GeocodingResult` is imported
 * from ts-maps, never redeclared, so MapsHQ results stay exactly the shape
 * ts-maps' geocoder controls, search engine and address verifier read.
 */

import type { GeocodingResult } from 'ts-maps/services'

export type { GeocodingResult }

/** ts-maps `AddressConfidence`: how precisely the point locates the address. */
export type ResultConfidence = 'rooftop' | 'interpolated' | 'street'

/** The finer location quality (ADR 0004); new values may be added within `/v1`. */
export type ResultAccuracy = 'rooftop' | 'entrance' | 'parcel' | 'range' | 'interpolated' | 'nearest' | 'centroid'

/** `placeType` values MapsHQ emits. */
export type ResultPlaceType = 'address' | 'place' | 'postcode' | 'region' | 'district' | 'country' | 'poi'

/** A MapsHQ result: a ts-maps `GeocodingResult` with the stable id (#58) alongside. */
export type MapsHqResult = GeocodingResult & { id?: string }

/** The response body of `/v1/search` and `/v1/suggest` (ADR 0004). */
export interface ResultEnvelope {
  results: MapsHqResult[]
  /** Credit lines for the data behind the results (#44). */
  attribution: string
  /** Whether results may be stored indefinitely (`permanent`) or only temporarily (`temporary`, #144). */
  storage?: 'temporary' | 'permanent'
}
