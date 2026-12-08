import type { HealthConfig } from '@stacksjs/router'
import { addressStoreProbe, releaseProbe, searchEngineProbe } from '../app/Health/probes'
import mapshq from './mapshq'

/**
 * **Health probes**
 *
 * What `/api/health/ready` (and its alias `/api/health`) checks besides the
 * database and cache: the search stack (#68). Every probe is required, so a
 * failure answers 503 and takes the instance out of service; `/api/health/live`
 * stays 200 throughout, because restarting the process fixes none of these.
 * The probes are in app/Health/probes.ts; docs/operations/slos-and-runbooks.md
 * says what each failure means.
 */
export default {
  timeoutMs: mapshq.health.timeoutMs,
  cacheMs: mapshq.health.cacheMs,
  probes: {
    'search-engine': { run: searchEngineProbe, required: true },
    'address-store': { run: addressStoreProbe, required: true },
    'release': { run: releaseProbe, required: true },
  },
} satisfies HealthConfig
