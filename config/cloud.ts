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
    hosts: [{ host: '184.197.11.148', user: 'ubuntu' }],
    hostKey: 'accept-new',
    // The deploy user is not root: remote scripts run through `sudo -n`.
    sudo: true,
  },

  mode: 'server',

  /**
   * The index builder (#38): a machine rented for one `maps:build`, next to
   * the Overture bucket in us-west-2, that uploads the release it built and
   * removes itself (scripts/index-build.sh, DEPLOY.md "Index releases").
   *
   * The serving box has 8 GiB; a build holds whole countries in DuckDB and
   * sorts on the instance-store drives, hence 64 GiB and local NVMe.
   */
  jobMachines: {
    'index-build': {
      script: 'scripts/index-build.sh',
      instanceTypes: ['m7gd.4xlarge', 'm6gd.4xlarge', 'r7gd.2xlarge', 'r6gd.2xlarge'],
      // Spot for trials; MAPS_BUILDER_MARKET=on-demand for a full build, which
      // runs for hours: AWS reclaimed one 2 h in, after release assembly.
      market: env.MAPS_BUILDER_MARKET === 'on-demand' ? 'on-demand' : 'spot',
      region: 'us-west-2',
      diskGb: 60,
      instanceStore: true,
      artifact: {
        bucket: 'mapshq-artifacts',
        prefix: 'jobs/index-build',
        region: 'us-west-2',
        accessKeyIdEnv: 'MAPS_BUILDER_AWS_ACCESS_KEY_ID',
        secretAccessKeyEnv: 'MAPS_BUILDER_AWS_SECRET_ACCESS_KEY',
      },
      maxAgeHours: 24,
      silenceMinutes: 90,
      // Read when the job is launched, so one run can be narrowed without a commit.
      env: {
        // The machine gets text. `??`, not `||`: MAPS_BUILD_UPLOAD=false must
        // stay 'false' (it once read as a boolean and `|| 'true'` uploaded a trial).
        MAPS_BUILDER_COMMIT: String(env.MAPS_BUILDER_COMMIT ?? ''),
        MAPS_BUILD_RELEASE: String(env.MAPS_BUILD_RELEASE ?? ''),
        MAPS_BUILD_COUNTRIES: String(env.MAPS_BUILD_COUNTRIES ?? ''),
        MAPS_BUILD_UPLOAD: String(env.MAPS_BUILD_UPLOAD ?? 'true'),
        // The Overture release to stage from, and what the builder's hour costs for its report.
        MAPS_BUILD_OVERTURE: String(env.MAPS_BUILD_OVERTURE ?? ''),
        MAPS_BUILDER_HOURLY_COST: String(env.MAPS_BUILDER_HOURLY_COST ?? ''),
      },
    },
  },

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
        // Where the builder (#38) uploads releases; maps:publish fetches from it.
        MAPS_ARTIFACTS_BUCKET: 'mapshq-artifacts',
        MAPS_ARTIFACTS_REGION: 'us-west-2',
        MAPS_RELEASE_POINTER: '/data/maps/current.json',
        MAPS_STORE_PATH: '/data/maps/current',
        MAPS_REGION: 'us-east-1',
        MAPS_REPLICA_ROLE: 'primary',
        // A refresh builds on the rented builder machine (#38), never on this host.
        MAPS_REFRESH_BUILDER: 'remote',
      },
    },

    // Optional EU read-only search replica (#99): serves `/v1` via Typesense +
    // Tier 2 in `eu-central-1`; accounts, billing, and dashboard stay on primary.
    'eu-replica': {
      type: 'production',
      deployBranch: 'main',
      region: 'eu-central-1',
      variables: {
        APP_ENV: 'production',
        NODE_ENV: 'production',
        LOG_LEVEL: 'info',
        DB_CONNECTION: 'postgres',
        CACHE_DRIVER: 'redis',
        QUEUE_DRIVER: 'database',
        CACHE_PREFIX: 'mapshq:eu:cache',
        QUEUE_PREFIX: 'mapshq:eu:queue',
        DB_POOL_MAX: '5',
        MAPS_ENGINE: 'typesense',
        MAPS_ARTIFACTS_PATH: '/data/maps/releases',
        // Where the builder (#38) uploads releases; maps:publish fetches from it.
        MAPS_ARTIFACTS_BUCKET: 'mapshq-artifacts',
        MAPS_ARTIFACTS_REGION: 'us-west-2',
        MAPS_RELEASE_POINTER: '/data/maps/current.json',
        MAPS_STORE_PATH: '/data/maps/current',
        MAPS_REGION: 'eu-central-1',
        MAPS_REPLICA_ROLE: 'replica',
        MAPS_REPLICA_CACHE_TTL_MS: '30000',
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

      // Shared hq-production-app (r8g.xlarge) owns the root/data volumes,
      // PostgreSQL 16, Redis, and Typesense 30.2 (/data/typesense).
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
            // The shared HQ box accepts :443 from Cloudflare IPs only, so a
            // direct TLS probe from CI or a laptop always times out and would
            // flip every record to DNS-only. rpx holds the origin certificates
            // on disk, which is the precondition for skipping the probe.
            skipOriginProbe: true,
          },
        },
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
    // BunPress documentation (#118), built locally and mounted at /docs on
    // mapshq.org alongside `llms.txt`, `llms-full.txt`, and plain-markdown pages.
    docs: {
      root: './dist/docs/.bunpress',
      path: '/docs',
      domain,
      deploy: 'server',
      build: 'PATH="$PWD/node_modules/.bin:$PATH" bun node_modules/@stacksjs/buddy/dist/cli.js build docs && bun node_modules/@stacksjs/buddy/dist/cli.js docs:llms --out dist/docs/.bunpress --base-url https://mapshq.org/docs && test -d dist/docs/.bunpress',
    },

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
        'bun node_modules/@stacksjs/buddy/dist/cli.js seed --class DataSourceSeeder --skip-models || true',
      ],
      queues: [
        { connection: 'database', queue: 'default', processes: 1, timeout: 120, tries: 3, memory: 192 },
        // Releases (#38, #41, #42): RefreshIndexJob waits for the builder machine to come up, and
        // PublishReleaseJob's import and canary take most of an hour; one at a time.
        { connection: 'database', queue: 'releases', processes: 1, timeout: 3 * 60 * 60, tries: 1, memory: 1024 },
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
        MAPS_ENGINE: 'typesense',
        MAPS_ARTIFACTS_PATH: '/data/maps/releases',
        // Where the builder (#38) uploads releases; maps:publish fetches from it.
        MAPS_ARTIFACTS_BUCKET: 'mapshq-artifacts',
        MAPS_ARTIFACTS_REGION: 'us-west-2',
        MAPS_RELEASE_POINTER: '/data/maps/current.json',
        MAPS_STORE_PATH: '/data/maps/current',
        MAPS_REGION: 'us-east-1',
        MAPS_REPLICA_ROLE: 'primary',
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
        MAPS_ENGINE: 'typesense',
        MAPS_ARTIFACTS_PATH: '/data/maps/releases',
        // Where the builder (#38) uploads releases; maps:publish fetches from it.
        MAPS_ARTIFACTS_BUCKET: 'mapshq-artifacts',
        MAPS_ARTIFACTS_REGION: 'us-west-2',
        MAPS_RELEASE_POINTER: '/data/maps/current.json',
        MAPS_STORE_PATH: '/data/maps/current',
        MAPS_REGION: 'us-east-1',
        MAPS_REPLICA_ROLE: 'primary',
      },
    },

    www: {
      domain: `www.${domain}`,
      redirect: `https://${domain}`,
    },

    docsHost: {
      domain: `docs.${domain}`,
      redirect: `https://${domain}/docs`,
    },
  },
}

const config: CloudConfig = {}

export default config
