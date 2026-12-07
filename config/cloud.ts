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
 *   Typesense                 3.0 GB   budget without street geopoint (#221); memoryHigh 3.3 GB, memoryMax 3.8 GB
 *   Bun: main, api, worker    0.83 GB  the sum of their memoryHigh (256M + 384M + 192M)
 *   Postgres                  0.13 GB  shared_buffers 64 MB, 20 connections, no parallel workers
 *   Redis                     0.1 GB   counters and rate-limit state only
 *   OS                        0.35 GB
 *   page cache (Tier 2)       the rest, ~3.8 GB (exceeds the entire 2.4–2.8 GB Tier 2 store)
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
    provider: 'ssh',
    // Deploy onto the shared HQ production Graviton4 r8g.xlarge box (`hq-production-app`).
    attachTo: 'hq',
  },

  ssh: {
    hosts: [{ host: '184.197.11.148', user: 'ubuntu', sudo: true }],
    hostKey: 'accept-new',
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

        // Every hostname the gateway answers for goes through Cloudflare's
        // edge (#93). The edge stamps `X-Origin-Verify` on each request and
        // rpx refuses a request without it, so nobody reaches the box by its
        // address. Port 80 stays open for certificate challenges, which is why
        // this is a shared secret and not a firewall allowlist.
        cdn: {
          provider: 'cloudflare',
          secret: env.CDN_ORIGIN_SECRET || undefined,
          cloudflare: {
            cache: {
              // Every page carries a per-visitor CSRF cookie and token, and
              // the origin sends `no-store` for it: documents are never held
              // at the edge.
              documentEdgeTtl: 0,
              // Held at the edge for the default 30 days and purged by every
              // deploy. A day in the browser, not a year: files under
              // `public/` that are not fingerprinted match the same rule.
              assetBrowserTtl: 86_400,
              // The API, the dashboards and the sign-in flow answer per
              // caller. `/v1/suggest` gets its own edge policy in #62.
              bypassPaths: ['/api', '/v1', '/hq', '/dashboard', '/admin', '/login', '/register', '/logout', '/cli', '/billing', '/legal/accept'],
            },
          },
        },
      },

      managedServices: {
        typesense: {
          version: '30.2',
          apiKey: env.TYPESENSE_API_KEY || '',
          dataDir: '/data/typesense',
          // Streets no longer index `location` (#221), saving ~1.1 GB at full NA+EU scale.
          memoryHigh: '3300M',
          memoryMax: '3800M',
          // Two cores, shared with the API: one thread per core avoids starving Bun
          // and halves per-thread scratch arenas.
          threadPoolSize: 2,
          // Bound search result cache (~5-10 MB) for repeated typeahead prefixes.
          cacheNumEntries: 1000,
          flags: {
            'max-indexing-concurrency': 2,
            'num-collections-parallel-load': 1,
            'num-documents-parallel-load': 500,
            'housekeeping-interval': 60,
            'db-compaction-interval': 86400,
            'memory-used-max-percentage': 75,
            'enable-lazy-filter': true,
            'max-per-page': 50,
          },
        },
        postgres: {
          // Accounts, keys, billing and usage: small tables and few writers.
          // Keeping buffers and worker processes lean leaves ~100 MB more for Tier 2 page cache.
          settings: {
            shared_buffers: '64MB',
            max_connections: 20,
            idle_session_timeout: '60000',
            work_mem: '4MB',
            temp_buffers: '4MB',
            wal_buffers: '2MB',
            maintenance_work_mem: '16MB',
            effective_cache_size: '128MB',
            autovacuum_max_workers: 1,
            max_parallel_workers: 0,
            max_parallel_workers_per_gather: 0,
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
      // Porkbun (#91). The first deploy created the zone and repointed the
      // nameservers; `compute.proxy.cdn` above puts the hosts behind the edge.
      // `tiles.mapshq.org` needs the zone in this account (#92).
      provider: 'cloudflare',
      domain,
      registrar: {
        provider: 'porkbun',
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
        { connection: 'database', queue: 'default', processes: 1, timeout: 120, tries: 3, memory: 192 },
      ],
      scheduler: true,
      memoryHigh: '256M',
      memoryMax: '512M',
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
      start: 'bun --smol node_modules/@stacksjs/actions/dist/serve/api.js',
      port: 3008,
      preStart: ['bun install --frozen-lockfile'],
      memoryHigh: '384M',
      memoryMax: '768M',
      env: {
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        MAPS_STORE_WORKERS: '1',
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
