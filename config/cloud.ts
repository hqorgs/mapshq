import type { CloudConfig } from '@stacksjs/types'
import type { CloudConfig as TsCloudConfig } from '@stacksjs/ts-cloud'
import { env } from '@stacksjs/env'
import { accountReconcileStatements, jobLauncherStatements, s3ReadStatements, s3ReadWriteStatements } from '@stacksjs/ts-cloud/drivers'
import deps from './deps'

const APP_SLUG = 'mapshq'
const domain = env.APP_DOMAIN || 'mapshq.org'

/**
 * A host of MapsHQ's own, for a restore when the shared HQ host is gone
 * (docs/runbooks/restore.md): `MAPS_RESTORE_HOST=<address> buddy deploy`.
 * Unset, MapsHQ deploys as a tenant of the HQ host, which provides Postgres,
 * Redis and Typesense; set, the deploy bootstraps the host and installs them,
 * as configured before MapsHQ joined the HQ host (b221420).
 */
const restoreHost = String(env.MAPS_RESTORE_HOST || '')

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
 *   Bun: main, api, worker    1.6 GB   the sum of their memoryHigh (768M + 640M + 192M)
 *   Postgres                  0.13 GB  shared_buffers 64 MB, 20 connections, no parallel workers
 *   Redis                     0.1 GB   counters and rate-limit state only
 *   OS                        0.35 GB
 *   page cache (Tier 2)       the rest, ~3 GB (exceeds the entire 2.4–2.8 GB Tier 2 store)
 *
 * Typesense sits far under its budget until a full release is imported, so
 * the page cache has most of the box until then.
 */
/**
 * The Tier 1 engine the API serves from (#224). `typesense` is ADR 0001's;
 * `sqlite` reads `tier1-<release>.sqlite` from MAPS_SQLITE_DIR through the
 * page cache, with no engine process. Switching it is a deploy, done as
 * docs/runbooks/engine-switch.md describes: the release the pointer names
 * must already be in the new engine.
 */
const SERVING_ENGINE: 'typesense' | 'sqlite' = 'typesense'

type ManagedServices = NonNullable<NonNullable<NonNullable<TsCloudConfig['infrastructure']>['compute']>['managedServices']>

/**
 * MapsHQ's Typesense. Only MapsHQ uses the one on the HQ host, so MapsHQ owns
 * it there (`tenantOwned`): every deploy installs and reconciles it, and a
 * restore host gets the same unit. A restart reloads the whole index (15.5M
 * documents), which takes minutes, hence the readiness wait.
 *
 * On the HQ host (31 GiB) its memory fits two releases side by side, about
 * 3.1 GB each: `maps:publish` imports the new one while the live one serves,
 * and a rollback needs the previous one. A restore host keeps ADR 0001's
 * budget for an 8 GiB box, so it serves one release; publishing there needs a
 * larger instance.
 *
 * The HQ host uses Typesense's default thread pool (8 per core): MapsHQ's
 * five-minute ops jobs queued behind a pool of 2. The small restore host keeps 2.
 */
const TYPESENSE: Exclude<NonNullable<ManagedServices['typesense']>, boolean> = {
  version: '30.2',
  apiKey: env.TYPESENSE_API_KEY || '',
  dataDir: '/data/typesense',
  memoryHigh: '7500M',
  memoryMax: '8500M',
  cacheNumEntries: 1000,
  flags: {
    'max-indexing-concurrency': 2,
    'num-collections-parallel-load': 1,
    'num-documents-parallel-load': 500,
    'housekeeping-interval': 60,
    'db-compaction-interval': 86400,
    // What the engine collects before it writes to its database. Its own 4 MB made it merge every 8 MB with up to 512 MB
    // already there: a release of 17 GB was written 14 times over, and searches waited for the disk (#41). 128 MB is what
    // RocksDB sizes the rest of the engine's database for. It holds two of these, 256 MB, in memory while it imports.
    'db-write-buffer-size': 128 * 1024 * 1024,
    'memory-used-max-percentage': 75,
    'enable-lazy-filter': true,
    'max-per-page': 50,
    // A snapshot every five minutes lets braft drop the raft log behind it, so
    // a publish's log stays a few GB instead of growing to the size of a whole
    // release (15 GB) before the hourly default trims it.
    'snapshot-interval-seconds': 300,
    // Refuse writes only when /data is nearly full, not at the 90% default: a
    // publish briefly holds two releases plus the download on that volume.
    'disk-used-max-percentage': 95,
  },
  readyTimeoutSeconds: 1200,
  tenantOwned: true,
}

/** The services a restore host installs: what the HQ host runs for MapsHQ. */
const RESTORE_HOST_SERVICES: ManagedServices = {
  typesense: { ...TYPESENSE, memoryHigh: '3300M', memoryMax: '3800M', threadPoolSize: 2 },
  postgres: true,
  redis: true,
}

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
    ...(restoreHost ? {} : { attachTo: 'hq' }),
  },

  ssh: {
    hosts: [{ host: restoreHost || '184.197.11.148', user: 'ubuntu' }],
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
        MAPS_BUILD_WORKERS: String(env.MAPS_BUILD_WORKERS ?? '3'),
        // The Overture release to stage from, and what the builder's hour costs for its report.
        MAPS_BUILD_OVERTURE: String(env.MAPS_BUILD_OVERTURE ?? ''),
        MAPS_BUILDER_HOURLY_COST: String(env.MAPS_BUILDER_HOURLY_COST ?? ''),
        // Ship Tier 1 as one SQLite file with the release (#224), for hosts on MAPS_ENGINE=sqlite.
        MAPS_SQLITE_ARTIFACT: String(env.MAPS_SQLITE_ARTIFACT ?? 'true'),
      },
    },
    // Benchmarks B2 (#6), B4 (#7) and the refresh under load (#41) on the instance type they are about, so
    // there is no second type to fall back to: scripts/benchmark.sh.
    'benchmark': {
      script: 'scripts/benchmark.sh',
      instanceTypes: [env.MAPS_BENCH_INSTANCE || 'm7g.xlarge'],
      market: 'on-demand',
      region: 'us-west-2',
      // The release, the engine's data twice over during a swap, and its log.
      diskGb: 150,
      artifact: {
        bucket: 'mapshq-artifacts',
        prefix: 'jobs/benchmark',
        region: 'us-west-2',
        accessKeyIdEnv: 'MAPS_BUILDER_AWS_ACCESS_KEY_ID',
        secretAccessKeyEnv: 'MAPS_BUILDER_AWS_SECRET_ACCESS_KEY',
      },
      maxAgeHours: 36,
      silenceMinutes: 90,
      env: {
        MAPS_BUILDER_COMMIT: String(env.MAPS_BUILDER_COMMIT ?? ''),
        MAPS_BENCH_RUN: String(env.MAPS_BENCH_RUN ?? ''),
        MAPS_BENCH_RELEASE: String(env.MAPS_BENCH_RELEASE ?? ''),
        MAPS_BENCH_FROM: String(env.MAPS_BENCH_FROM ?? ''),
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
        MAPS_ENGINE: SERVING_ENGINE,
        MAPS_SQLITE_DIR: '/data/maps/tier1',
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
        // What AWS bills an hour of it on demand (m7gd.4xlarge, us-west-2), for the build report's cost.
        MAPS_BUILDER_HOURLY_COST: '0.8543',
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
        // Unread: config/cache.ts fixes the cache prefix, so every box shares one namespace in the
        // primary's Redis (quota admissions, entitlements). State about one box carries its region.
        CACHE_PREFIX: 'mapshq:eu:cache',
        QUEUE_PREFIX: 'mapshq:eu:queue',
        DB_POOL_MAX: '5',
        MAPS_ENGINE: SERVING_ENGINE,
        MAPS_SQLITE_DIR: '/data/maps/tier1',
        MAPS_ARTIFACTS_PATH: '/data/maps/releases',
        // Where the builder (#38) uploads releases; maps:publish fetches from it.
        MAPS_ARTIFACTS_BUCKET: 'mapshq-artifacts',
        MAPS_ARTIFACTS_REGION: 'us-west-2',
        MAPS_RELEASE_POINTER: '/data/maps/current.json',
        MAPS_STORE_PATH: '/data/maps/current',
        MAPS_REGION: 'eu-central-1',
        MAPS_REPLICA_ROLE: 'replica',
        // DB_HOST and REDIS_URL are the primary's, over the private link (ADR 0002, #99):
        // set as secrets, never here. Quota admissions cross it in blocks of this many units.
        MAPS_METERING_LEASE_SIZE: '50',
      },
      infrastructure: {
        compute: {
          // 4 vCPU, 16 GiB, arm64: a refresh takes Typesense to 5.4 GB beside 5.6 GB of address
          // files. The disk holds two releases of 18.5 GB (docs/operations/capacity-and-cost.md).
          size: 'm7g.xlarge',
          disk: { size: 100, type: 'gp3', encrypted: true },
        },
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
      // PostgreSQL 16 and Redis. Typesense 30.2 (/data/typesense) there is
      // MapsHQ's own, reconciled by every deploy.
      webServer: 'rpx',

      // A host of MapsHQ's own gets the Bun the app is tested with, not the
      // newest one: the restore drill found Bun 1.5 refusing files 1.4 read.
      // The HQ host's Bun is its owner's.
      ...(restoreHost ? { runtimeVersion: String(deps.dependencies?.bun) } : {}),

      // On a restore host of its own, MapsHQ runs the services the HQ host
      // otherwise provides, with the same settings (ADR 0001's memory budget).
      managedServices: restoreHost ? RESTORE_HOST_SERVICES : { typesense: TYPESENSE },

      /**
       * CloudWatch alarms on the shared host (#96), put there by every deploy
       * with the deploy identity. The host is HQ's, so its system check only
       * notifies: recovering the instance is its owner's call. Each alarm goes
       * to the `mapshq-production-alarms` topic, which posts to MapsHQ's own
       * route; it mails ops through CommsHQ and reports to BugHQ
       * (docs/runbooks/alerts.md).
       */
      monitoring: {
        alarms: {
          instanceStatusCheck: true,
          systemStatusCheck: true,
          cpu: { threshold: 85, periodSeconds: 300, evaluationPeriods: 2 },
          // Bytes the host sends in an hour. Cloudflare serves the cached
          // bulk, so a scrape or a runaway sync shows here first.
          networkOut: { gigabytes: 20 },
          // Mailed straight to the alerts inbox by SNS, and posted to the app,
          // which mails it again with context, reports it to BugHQ and posts
          // it to Discord. The direct mail still arrives when the app is down.
          notify: {
            emails: env.ALERTS_EMAIL ? [env.ALERTS_EMAIL] : [],
            endpoints: [`https://${domain}/api/ops/alarms`],
          },
        },
      },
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
              // Assets are held at the edge for the default 30 days and purged by
              // every deploy. A browser keeps one as long as the app says: a year
              // for a file with its hash in the name, an hour for the others under
              // `public/`, and never a 404.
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
      // `buddy db:restore-test` restores the newest dump into a scratch
      // database it creates and drops (#95), so the app role may create one.
      createDatabases: true,
    },

    /**
     * The two MapsHQ buckets (#88), converged by `cloud account:apply` and by
     * every deploy: private, encrypted, TLS only, tagged Project=mapshq.
     */
    storage: {
      // Releases the builder (#38) uploads; the box only reads them. Releases
      // are pruned by count when one is published (`config.mapshq.artifacts.keep`,
      // #39), never by age, which could expire the live one; the job logs and
      // reports under `jobs/` expire on their own.
      artifacts: {
        bucket: 'mapshq-artifacts',
        region: 'us-west-2',
        lifecycleRules: [
          { id: 'job-runs', prefix: 'jobs/', expirationDays: 30, abortIncompleteMultipartUploadDays: 2 },
          { id: 'incomplete-uploads', prefix: 'releases/', abortIncompleteMultipartUploadDays: 2 },
        ],
      },
      // Postgres dumps (#95), encrypted on the box with DB_BACKUP_KEY before
      // upload. Daily dumps live 14 days, weekly ones 8 weeks (in Standard-IA
      // after 30 days: Glacier's 90-day minimum outlives them); a deleted or
      // overwritten object is kept 7 days.
      backups: {
        bucket: 'mapshq-backups',
        region: 'us-east-1',
        versioning: true,
        lifecycleRules: [
          { id: 'postgres-daily', prefix: 'postgres/daily/', expirationDays: 15, noncurrentVersionExpirationDays: 7, abortIncompleteMultipartUploadDays: 2 },
          { id: 'postgres-weekly', prefix: 'postgres/weekly/', expirationDays: 57, transitions: [{ days: 30, storageClass: 'STANDARD_IA' }], noncurrentVersionExpirationDays: 7, abortIncompleteMultipartUploadDays: 2 },
        ],
      },
    },

    /**
     * What MapsHQ may spend in this account a month (#96), counted before
     * credits so the alert still fires while credits pay the bill. Interim
     * figures until #98 measures the real cost: the box is the shared HQ
     * host's and is not billed to MapsHQ; this is builders, buckets and
     * transfer. Both notify the alarm topic, so they reach ops mail and
     * BugHQ the way the alarms do.
     */
    budget: {
      monthly: 50,
      thresholds: [80, { percent: 100, forecast: true }],
      notify: { alarmTopic: true },
    },
    budgets: {
      // The build region alone, low enough that a builder left running
      // (m7gd.4xlarge is about $0.85 an hour) crosses it within a day.
      'build-region': {
        monthly: 15,
        regions: ['us-west-2'],
        thresholds: [50, 100],
        notify: { alarmTopic: true },
      },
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
      records: [
        // The public status page (#106). StatusHQ serves it, on the same box,
        // and issues its certificate; it lists this hostname in its
        // app/Support/managedStatusHosts.ts. Proxied, because the box takes
        // :443 from Cloudflare only.
        { type: 'A', name: 'status', content: '184.197.11.148', proxied: true, comment: 'StatusHQ status page' },
      ],
    },

    // The API edge cache (#62, ADR 0011), on routes in front of the origin:
    // repeats of a suggest or search answered from Cloudflare's cache, each
    // replayed to the origin to be checked and billed. It fails open: a
    // request it cannot cache, or whose key the KV store (app/Edge/keyStore.ts)
    // does not list, goes to the origin untouched. Declared once the deploy
    // token has Workers Routes: Edit and Workers KV Storage: Edit on the
    // mapshq.org zone (docs/runbooks/edge-cache.md): MAPS_EDGE_WORKER=true.
    ...(env.MAPS_EDGE_WORKER
      ? {
          workers: {
            apiEdge: {
              name: 'mapshq-api-edge',
              entry: 'cloud/workers/api-edge.ts',
              bindings: { kvNamespaces: { MAPSHQ_API_KEYS: String(env.MAPS_EDGE_KEYS_NAMESPACE || 'mapshq-api-keys') } },
              routes: [`api.${domain}/v1/suggest*`, `api.${domain}/v1/search*`],
            },
          },
        }
      : {}),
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
      // It needs about 470 MB. At 256M half of that sat in swap and pages took over ten seconds
      // whenever many were asked for at once (docs/operations/capacity-and-cost.md).
      memoryHigh: '768M',
      memoryMax: '1G',
      env: {
        APP_ENV: 'production',
        NODE_ENV: 'production',
        PORT_API: '3008',
        API_URL: 'http://127.0.0.1:3008',
        QUEUE_WORKER_CONCURRENCY: '1',
        MAPS_STORE_WORKERS: '1',
        MAPS_ENGINE: SERVING_ENGINE,
        MAPS_SQLITE_DIR: '/data/maps/tier1',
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
      // It starts at 225 MB, and its caches of answers (`mapshq.resultCache`, `typesense.costlyBytes`)
      // add up to 200. At 384M it stood still for five minutes on 27 December 2026 (#393), and the
      // website passes `/v1` and `/api` on to it.
      memoryHigh: '640M',
      memoryMax: '1G',
      env: {
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        MAPS_STORE_WORKERS: '1',
        MAPS_ENGINE: SERVING_ENGINE,
        MAPS_SQLITE_DIR: '/data/maps/tier1',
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

/**
 * The AWS identities MapsHQ uses (#88), each an IAM user under
 * /ts-cloud/mapshq/ with one managed policy of exactly these statements.
 * Created and rotated by an administrator with
 * `cloud account:apply --identities` (DEPLOY.md "AWS account"); never by a
 * deploy, so neither identity can widen its own rights.
 */
tsCloud.infrastructure!.identities = {
  // AWS_ACCESS_KEY_ID on the box: read releases, write Postgres dumps, and
  // launch and reap the index builder in us-west-2 (tag-scoped).
  box: {
    description: 'The MapsHQ app on the shared HQ host',
    statements: [
      ...s3ReadStatements('mapshq-artifacts'),
      ...s3ReadWriteStatements('mapshq-backups', 'postgres/'),
      ...jobLauncherStatements({ project: APP_SLUG, region: 'us-west-2' }),
    ],
  },
  // STUDIO_AWS_ACCESS_KEY_ID, read by the Studio release workflow and held back
  // from the box (#139): publish and withdraw desktop releases, and nothing else.
  studio: {
    description: 'MapsHQ Studio releases, from release-desktop.yml',
    statements: s3ReadWriteStatements('mapshq-artifacts', 'desktop-updates/'),
  },
  // TILES_AWS_ACCESS_KEY_ID in stacksjs/wildloop, whose weekly workflow rents the
  // machine that builds the planet tiles both sites serve. Its own Project tag:
  // neither launcher can touch the other's machines.
  tiles: {
    description: 'The weekly planet tile build, from stacksjs/wildloop',
    statements: jobLauncherStatements({ project: `${APP_SLUG}-tiles`, region: 'us-west-2' }),
  },
  // DEPLOY_AWS_ACCESS_KEY_ID, held back from the box: what a deploy
  // converges, derived from the declarations above.
  deploy: {
    description: 'buddy deploy: the MapsHQ buckets, alarms, alarm topic and budgets',
    statements: accountReconcileStatements(tsCloud, 'production'),
  },
}

/**
 * What signs, notarizes and uploads a Studio release (#139). The workflow reads
 * them with scripts/studio-release-keys.ts, whose list a test holds to this one.
 * APPLE_TEAM_ID is left out: it is in every signed app, and sign in with Apple
 * would need it on the box (config/services.ts).
 */
const STUDIO_RELEASE_KEYS = [
  'APPLE_CERTIFICATE_BASE64',
  'APPLE_CERTIFICATE_PASSWORD',
  'APP_STORE_CONNECT_API_KEY_ID',
  'APP_STORE_CONNECT_API_ISSUER_ID',
  'APP_STORE_CONNECT_API_KEY',
  'DESKTOP_UPDATE_PRIVATE_KEY',
  'STUDIO_AWS_ACCESS_KEY_ID',
  'STUDIO_AWS_SECRET_ACCESS_KEY',
]

const config: CloudConfig = {
  // The running app purges Cloudflare itself: on `release:activated` it drops
  // the previous release's cached answers by cache tag (#62). `buddy deploy`
  // keeps CLOUDFLARE_API_TOKEN off the box as a deploy-only key, which left
  // that purge with no token. One token serves the deploy and the purge.
  //
  // The Studio release keys (#139) are read by release-desktop.yml alone. The
  // website serves what a release published and never signs one.
  deployOnlyEnv: { keep: ['CLOUDFLARE_API_TOKEN'], keys: STUDIO_RELEASE_KEYS },
}

export default config
