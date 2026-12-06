import type { CloudConfig } from '@stacksjs/types'
import type { CloudConfig as TsCloudConfig } from '@stacksjs/ts-cloud'
import { env } from '@stacksjs/env'

const APP_SLUG = 'mapshq'
const domain = env.APP_DOMAIN || 'mapshq.org'

/**
 * The MapsHQ production box (#89): one Graviton instance with 8 GiB of RAM in
 * us-east-1, deployed by `buddy deploy`.
 *
 * Every limit below is one line of the memory budget in
 * docs/adr/0001-search-architecture.md. The budget is enforced here, by
 * systemd, so a service that outgrows its share is reclaimed or restarted
 * instead of pushing the Tier 2 files out of the page cache:
 *
 *   Typesense                 4.2 GB   budget; memoryHigh 4.4 GB, memoryMax 4.9 GB
 *   Bun: main, api, worker    1.15 GB  the sum of their memoryHigh
 *   Postgres                  0.25 GB  shared_buffers 128 MB, 40 connections
 *   Redis                     0.1 GB   counters and rate-limit state only
 *   OS                        0.35 GB
 *   page cache (Tier 2)       the rest, about 2.1 GB
 *
 * Typesense sits far under its budget until a full release is imported, so
 * the page cache has most of the box until then.
 */
export const tsCloud: TsCloudConfig = {
  project: {
    name: APP_SLUG,
    slug: APP_SLUG,
    region: 'us-east-1',
  },

  stateDir: 'storage/cloud',

  cloud: {
    provider: 'aws',
  },

  mode: 'server',

  environments: {
    production: {
      type: 'production',
      deployBranch: 'main',
      region: 'us-east-1',
      variables: {
        APP_ENV: 'production',
        NODE_ENV: 'production',
        LOG_LEVEL: 'info',
        DB_CONNECTION: 'postgres',
        CACHE_DRIVER: 'redis',
        QUEUE_DRIVER: 'database',
        CACHE_PREFIX: 'mapshq:cache',
        QUEUE_PREFIX: 'mapshq:queue',
        DB_POOL_MAX: '5',
        // The production street index (ADR 0001). It answers nothing until a
        // release has been imported (#41).
        MAPS_ENGINE: 'typesense',
        MAPS_ARTIFACTS_PATH: '/data/maps/releases',
        MAPS_RELEASE_POINTER: '/data/maps/current.json',
        MAPS_STORE_PATH: '/data/maps/current',
      },
    },
  },

  infrastructure: {
    compute: {
      instances: 1,
      // 2 vCPU, 8 GiB, arm64. A raw instance type is used as written and
      // carries its own architecture.
      size: 'm7g.large',
      disk: {
        size: 30,
        type: 'gp3',
        encrypted: true,
      },

      // Index data lives off the root disk: the Typesense data directory, the
      // Tier 2 SQLite files and two releases side by side during a swap. Sized
      // for that with room to spare; a volume can grow later but never shrink.
      volumes: {
        data: {
          size: 60,
          mountPath: '/data',
          type: 'gp3',
          encrypted: true,
          snapshots: { schedule: 'daily', retention: { count: 7 } },
        },
      },

      webServer: 'rpx',
      proxy: {
        engine: 'rpx',
        onDemandTls: true,
        onDemandTlsEmail: `hello@${domain}`,
      },

      managedServices: {
        typesense: {
          version: '30.2',
          apiKey: env.TYPESENSE_API_KEY || '',
          dataDir: '/data/typesense',
          memoryHigh: '4400M',
          memoryMax: '4900M',
          // Two cores, shared with the API: one request thread per core
          // keeps a burst of searches from starving the Bun processes.
          threadPoolSize: 4,
          // Bound search result cache (~10-20 MB) for repeated typeahead prefixes.
          cacheNumEntries: 2000,
          flags: {
            'enable-search-analytics': false,
            'enable-search-logging': false,
            'max-indexing-concurrency': 2,
            'num-collections-parallel-load': 1,
          },
        },
        postgres: {
          // Accounts, keys, billing and usage: small tables and few writers.
          settings: {
            shared_buffers: '128MB',
            max_connections: 30,
            work_mem: '4MB',
            maintenance_work_mem: '32MB',
            effective_cache_size: '256MB',
          },
        },
        redis: true,
      },
    },

    appDatabase: {
      engine: 'postgres',
      name: APP_SLUG,
      username: APP_SLUG,
      password: env.DB_PASSWORD,
      port: 5432,
    },

    dns: {
      // The zone is served by Cloudflare and the domain is registered at
      // Porkbun (#91). On the first deploy ts-cloud creates the zone, copies
      // Porkbun's records across, verifies them and only then repoints the
      // nameservers. `tiles.mapshq.org` needs the zone in this account (#92).
      provider: 'cloudflare',
      domain,
      registrar: {
        provider: 'porkbun',
        proxied: [domain, `www.${domain}`, `api.${domain}`],
      },
      zone: {
        // The origin holds a real certificate, so the edge verifies it.
        ssl: 'strict',
        alwaysUseHttps: true,
        minTlsVersion: '1.2',
        // City and coordinates of the caller, for proximity bias (#57).
        visitorLocationHeaders: true,
        tieredCache: 'smart',
      },
    },
  },

  sites: {
    main: {
      root: '.',
      path: '/',
      domain,
      // `--smol` keeps the marketing/dashboard JSC heap tight so more RAM stays
      // free for the OS page cache serving Tier 2 SQLite shards.
      start: 'bun --smol node_modules/@stacksjs/buddy/dist/serve-entry.js',
      port: 3000,
      framework: 'stacks',
      preStart: [
        'bun install --frozen-lockfile',
        'bun node_modules/@stacksjs/buddy/dist/cli.js migrate',
        'bun node_modules/@stacksjs/buddy/dist/cli.js queue:table',
      ],
      queues: [
        { connection: 'database', queue: 'default', processes: 1, timeout: 120, tries: 3, memory: 256 },
      ],
      scheduler: true,
      memoryHigh: '384M',
      memoryMax: '768M',
      env: {
        APP_ENV: 'production',
        NODE_ENV: 'production',
        PORT_API: '3008',
        API_URL: 'http://127.0.0.1:3008',
        QUEUE_WORKER_CONCURRENCY: '1',
        MAPS_STORE_WORKERS: '1',
      },
    },

    // Every route file is served from the root with the prefix its key in
    // app/Routes.ts gives it, so `routes/v1.ts` is https://api.mapshq.org/v1.
    api: {
      root: '.',
      domain: `api.${domain}`,
      start: 'bun node_modules/@stacksjs/actions/dist/serve/api.js',
      port: 3008,
      preStart: ['bun install --frozen-lockfile'],
      memoryHigh: '512M',
      memoryMax: '1G',
      env: {
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
      },
    },

    www: {
      domain: `www.${domain}`,
      redirect: `https://${domain}`,
    },
  },
}

const config: CloudConfig = {}

export default config
