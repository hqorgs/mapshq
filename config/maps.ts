import { env } from '@stacksjs/env'

/**
 * **MapsHQ**
 *
 * `store` configures the Tier 2 address store reader (#49,
 * `app/Search/AddressStore.ts`): where the active release lives, how many
 * workers hold its read-only handles, and how long a request may wait for
 * them before it degrades to street confidence. `resolve` bounds how far
 * house-number interpolation may reach.
 */
export default {
  store: {
    /** A release directory of `addr-<shard>.sqlite` files with their manifests, or one such file. */
    path: env.MAPS_STORE_PATH,
    /** Workers holding read-only SQLite handles. Lookups never run on the main thread. */
    workers: env.MAPS_STORE_WORKERS,
    /** SQLite `mmap_size` per handle; 0 reads through the page cache with pread. */
    mmapBytes: env.MAPS_STORE_MMAP_BYTES,
    /** Budget for one request's lookups before the result is `unavailable`. */
    timeoutMs: env.MAPS_STORE_TIMEOUT_MS,
  },

  /** Shared `/v1` request parameters (#57, `app/Search/params.ts`). */
  params: {
    maxCountries: 10,
    maxLimit: 10,
    defaultLimit: 5,
  },

  /**
   * Final ranking weights (#51, `app/Search/rank.ts`). Inside one text-match
   * tier, the blend of house-number hit, closeness and importance orders
   * results; the defaults are `DEFAULT_RANK_WEIGHTS`.
   */
  rank: {
    number: env.MAPS_RANK_WEIGHT_NUMBER,
    distance: env.MAPS_RANK_WEIGHT_DISTANCE,
    importance: env.MAPS_RANK_WEIGHT_IMPORTANCE,
    distanceHalfKm: env.MAPS_RANK_DISTANCE_HALF_KM,
    importanceCeiling: 1_000_000,
    buckets: 6,
  },

  /**
   * Privacy (#112, docs/privacy/data-inventory.md). Queries are stored only as
   * `redactQuery` output keyed by `queryHashKey`; retention is in days.
   */
  privacy: {
    queryHashKey: env.MAPS_QUERY_HASH_KEY,
    retention: {
      requestLogsDays: 30,
      suggestSessionsHours: 24,
      connectCodesMinutes: 15,
      batchFilesDays: 7,
      closedAccountDays: 30,
      auditLogDays: 365,
    },
  },

  /**
   * Golden-query suite (#59, `app/Search/golden.ts`): minimum recall@1 on clean
   * full addresses and on one-typo variants, and how far a country may fall
   * below its committed baseline (tests/golden/baseline.json) before failing.
   */
  golden: {
    thresholds: { clean: 0.95, typo: 0.85 },
    tolerance: 0.01,
  },

  /** House-number resolution (#50, `app/Search/resolveHouseNumber.ts`). */
  resolve: {
    /** Same-parity neighbours, or a range's two ends, further apart than this are not interpolated between. */
    maxInterpolationGapMeters: env.MAPS_RESOLVE_MAX_GAP_METERS,
  },

  /**
   * The index build (#21, #37): `dir` holds one working directory per build
   * (`<dir>/<release>/stage`, `.../conflate`, `.../streets`); `overtureRelease`
   * pins the Overture release every Overture source is staged from (#22).
   */
  build: {
    dir: env.MAPS_BUILD_DIR,
    overtureRelease: env.MAPS_OVERTURE_RELEASE,
  },

  /**
   * Legal documents (#87, resources/views/legal/, app/Legal/). Raising
   * `termsVersion` asks every team to accept the terms again at its next
   * signed-in request (app/Middleware/EnsureTermsAccepted.ts). Raise it only
   * for a material change.
   */
  legal: {
    termsVersion: '0.1-draft',
  },
}
