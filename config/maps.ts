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

  /** House-number resolution (#50, `app/Search/resolveHouseNumber.ts`). */
  resolve: {
    /** Same-parity neighbours, or a range's two ends, further apart than this are not interpolated between. */
    maxInterpolationGapMeters: env.MAPS_RESOLVE_MAX_GAP_METERS,
  },
}
