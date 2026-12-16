/**
 * The scope that marks a key as MapsHQ's own (status probes, load tests):
 * never metered, never billed, never held to its team plan's rate. No customer
 * can give a key this scope (`buddy maps:internal-key` creates them). A module
 * of its own, with no imports, so config/security.ts can read it while the
 * config is still loading.
 */
export const INTERNAL_SCOPE = 'internal'
