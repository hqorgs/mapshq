import type { SearchEngineConfig } from '@stacksjs/types'

/**
 * **Search Engine Options**
 *
 * This configuration defines all of your search engine options. Because Stacks is fully-typed,
 * you may hover any of the options below and the definitions will be provided. In case
 * you have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
import { env } from '@stacksjs/env'

/**
 * The Tier 1 street index runs on Typesense (ADR 0001, app/Search/TypesenseStreetIndex.ts),
 * selected for MapsHQ with `MAPS_ENGINE=typesense` (config/mapshq.ts). There is no default
 * key: locally, TYPESENSE_API_KEY is the one the server was started with (docs/development.md).
 */
export default {
  driver: 'typesense',
  typesense: {
    host: env.TYPESENSE_HOST ?? '127.0.0.1',
    port: env.TYPESENSE_PORT ?? 8108,
    protocol: env.TYPESENSE_PROTOCOL ?? 'http',
    apiKey: env.TYPESENSE_API_KEY ?? '',
  },
} satisfies SearchEngineConfig
