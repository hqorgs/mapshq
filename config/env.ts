import { defineEnv } from '@stacksjs/env'
import { schema } from '@stacksjs/validation/runtime'

/**
 * **Env Configuration & Validations**
 *
 * This configuration defines all of your Env validations. Because Stacks is fully-typed, you
 * may hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 *
 * This file is also where `env` gets its types. Declare a variable here and
 * `env.YOUR_VARIABLE` is typed everywhere, from its validator - `schema.number()`
 * is a `number`, `schema.enum([...])` is the union of those literals. There is
 * nothing to generate and nothing to keep in step: a variable set only in your
 * deploy secrets is typed exactly like one in your local `.env`.
 */
const envSchema = defineEnv({
  APP_NAME: {
    validation: schema.string(),
    default: 'Stacks',
  },

  APP_ENV: {
    validation: schema.enum(['local', 'development', 'dev', 'staging', 'stage', 'production', 'prod', 'test', 'testing']),
    default: 'local',
  },

  APP_KEY: {
    validation: schema.string(),
    default: 'base64:1234567890',
  },

  ANALYTICSHQ_SITE_ID: {
    validation: schema.string(),
    default: '',
  },

  ANALYTICSHQ_URL: {
    validation: schema.string(),
    default: '',
  },

  ANALYTICSHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_PROJECT_ID: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_BASE_URL: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_PROJECT: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_BROWSER_KEY: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_PROJECT_ID: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_DSN: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_HOST: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_PROJECT: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_RELEASE: {
    validation: schema.string(),
    default: '',
  },

  STATUSHQ_URL: {
    validation: schema.string(),
    default: '',
  },

  STATUSHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  STATUSHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  /** The bearer secret StatusHQ's webhook channel sends to `/api/webhooks/statushq` (#137). */
  STATUSHQ_WEBHOOK_SECRET: {
    validation: schema.string(),
    default: '',
  },

  SUPPORTHQ_URL: {
    validation: schema.string(),
    default: '',
  },

  SUPPORTHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  SUPPORTHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  SUPPORTHQ_PROJECT_ID: {
    validation: schema.string(),
    default: '',
  },
  SUPPORTHQ_ENABLED: { validation: schema.boolean(), default: false },
  SUPPORTHQ_MESSENGER: { validation: schema.boolean(), default: false },

  COMMSHQ_URL: {
    validation: schema.string(),
    default: '',
  },

  COMMSHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  COMMSHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  REPORTSHQ_URL: {
    validation: schema.string(),
    default: '',
  },

  REPORTSHQ_LICENSE: {
    validation: schema.string(),
    default: '',
  },

  PORT: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_BACKEND: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_ADMIN: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_LIBRARY: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_DESKTOP: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_EMAIL: {
    validation: schema.number(),
    default: 3000,
  },
  PORT_DOCS: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_INSPECT: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_API: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_SYSTEM_TRAY: {
    validation: schema.number(),
    default: 3000,
  },

  APP_MAINTENANCE: {
    validation: schema.boolean(),
    default: false,
  },

  APP_MAINTENANCE_SECRET: {
    validation: schema.string(),
    default: '',
  },

  APP_COMING_SOON: {
    validation: schema.boolean(),
    default: false,
  },

  APP_COMING_SOON_SECRET: {
    validation: schema.string(),
    default: '',
  },

  DEBUG: {
    validation: schema.boolean(),
    default: false,
  },

  API_PREFIX: {
    validation: schema.string(),
    default: '/api',
  },

  DOCS_PREFIX: {
    validation: schema.string(),
    default: '/docs',
  },

  DB_CONNECTION: {
    validation: schema.enum(['mysql', 'sqlite', 'postgres', 'singlestore', 'vitess', 'turso', 'libsql']),
    default: 'mysql',
  },

  // Where `buddy db:backup` copies each dump: `s3://bucket/prefix` or
  // `disk://name/prefix`. Empty means dumps stay on the instance, which the
  // deploy warns about (stacksjs/stacks#2313).
  DB_BACKUP_DESTINATION: {
    validation: schema.string(),
    default: '',
  },
  // How many dumps `buddy db:backup` keeps, including the one the deploy takes
  // before migrating. Empty means `backups.retain` in config/database.ts, or 7.
  DB_BACKUP_RETAIN: {
    validation: schema.string(),
    default: '',
  },
  // How many seconds a dump may run before `buddy db:backup` stops it and
  // fails. Empty means `backups.timeout` in config/database.ts, or 3600.
  DB_BACKUP_TIMEOUT: {
    validation: schema.string(),
    default: '',
  },
  // Encrypts every dump before it is written (`buddy db:backup-key`, #95).
  // Keep a copy outside the box and the bucket: a dump cannot be restored
  // without the key it was made with.
  DB_BACKUP_KEY: {
    validation: schema.string(),
    default: '',
  },

  DB_VITESS_SHARDED: {
    validation: schema.boolean(),
    default: true,
  },

  // Turso / libSQL (DB_CONNECTION=turso). `libsql://` URLs use TLS; a local
  // `turso dev` server is plain `http://127.0.0.1:8080`.
  TURSO_DATABASE_URL: {
    validation: schema.string(),
    default: '',
  },

  TURSO_AUTH_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  // Log every query the builder runs. Development only (config/query-builder.ts).
  DB_VERBOSE: {
    validation: schema.boolean(),
    default: false,
  },

  DB_HOST: {
    validation: schema.string(),
    default: 'localhost',
  },

  DB_PORT: {
    validation: schema.number(),
    default: 3306,
  },

  DB_POOL_MAX: {
    validation: schema.number(),
    default: 10,
  },

  DB_POOL_IDLE_TIMEOUT_MS: {
    validation: schema.number(),
    default: 30_000,
  },

  DB_POOL_ACQUIRE_TIMEOUT_MS: {
    validation: schema.number(),
    default: 10_000,
  },

  /** Comma-separated read replica hostnames, e.g. `replica-a,replica-b`. */
  DB_READ_HOSTS: {
    validation: schema.string(),
    default: '',
  },

  /**
   * Send every read to a replica without the caller asking. Off by default:
   * replication is asynchronous, so this trades read-after-write correctness
   * for primary load. See `config/database.ts` -> `reads.autoRoute`.
   */
  DB_READ_AUTO_ROUTE: {
    validation: schema.boolean(),
    default: false,
  },

  AWS_ACCOUNT_ID: {
    validation: schema.string(),
    default: '',
  },

  // The box's own key (#88): the `mapshq-box` identity in config/cloud.ts,
  // which reads releases, writes Postgres dumps and launches the builder.
  AWS_ACCESS_KEY_ID: {
    validation: schema.string(),
    default: '',
  },

  AWS_SECRET_ACCESS_KEY: {
    validation: schema.string(),
    default: '',
  },

  // The deploy's key (#88): the `mapshq-deploy` identity, which converges the
  // buckets, alarms and budgets. A deploy-only key: never sent to the box.
  DEPLOY_AWS_ACCESS_KEY_ID: {
    validation: schema.string(),
    default: '',
  },

  DEPLOY_AWS_SECRET_ACCESS_KEY: {
    validation: schema.string(),
    default: '',
  },

  AWS_DEFAULT_REGION: {
    validation: schema.string(),
    default: '',
  },

  AWS_DEFAULT_PASSWORD: {
    validation: schema.string(),
    default: '',
  },

  MAIL_MAILER: {
    validation: schema.enum(['commshq', 'ses', 'sendgrid', 'mailgun', 'mailtrap', 'smtp', 'log', 'capture']),
    default: 'ses',
  },

  MAIL_HOST: {
    validation: schema.string(),
    default: '',
  },

  MAIL_PORT: {
    validation: schema.number(),
    default: 465,
  },

  MAIL_USERNAME: {
    validation: schema.string(),
    default: '',
  },

  MAIL_PASSWORD: {
    validation: schema.string(),
    default: '',
  },

  MAIL_FROM_ADDRESS: {
    validation: schema.string(),
    default: '',
  },

  SEARCH_ENGINE_DRIVER: {
    validation: schema.enum(['meilisearch', 'algolia', 'typesense']),
    default: 'meilisearch',
  },

  STRIPE_SECRET_KEY: {
    validation: schema.string(),
    default: '',
  },

  STRIPE_PUBLISHABLE_KEY: {
    validation: schema.string(),
    default: '',
  },

  STRIPE_WEBHOOK_SECRET: {
    validation: schema.string(),
    default: '',
  },

  STRIPE_CONNECT_ENABLED: {
    validation: schema.boolean(),
    default: false,
  },

  STRIPE_CONNECT_FEE_PERCENT: {
    validation: schema.number(),
    default: 10,
  },

  STRIPE_CONNECT_WEBHOOK_SECRET: {
    validation: schema.string(),
    default: '',
  },

  ADYEN_API_KEY: {
    validation: schema.string(),
    default: '',
  },

  ADYEN_MERCHANT_ACCOUNT: {
    validation: schema.string(),
    default: '',
  },

  ADYEN_ENVIRONMENT: {
    validation: schema.enum(['test', 'live']),
    default: 'test',
  },

  ADYEN_LIVE_URL_PREFIX: {
    validation: schema.string(),
    default: '',
  },

  ADYEN_HMAC_KEY: {
    validation: schema.string(),
    default: '',
  },

  PADDLE_API_KEY: {
    validation: schema.string(),
    default: '',
  },

  PADDLE_ENVIRONMENT: {
    validation: schema.enum(['sandbox', 'live']),
    default: 'sandbox',
  },

  PADDLE_WEBHOOK_SECRET: {
    validation: schema.string(),
    default: '',
  },

  PADDLE_CLIENT_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  PADDLE_TAX_CATEGORY: {
    validation: schema.string(),
    default: '',
  },

  LEMONSQUEEZY_API_KEY: {
    validation: schema.string(),
    default: '',
  },

  LEMONSQUEEZY_STORE_ID: {
    validation: schema.string(),
    default: '',
  },

  LEMONSQUEEZY_WEBHOOK_SECRET: {
    validation: schema.string(),
    default: '',
  },

  LEMONSQUEEZY_VARIANT_ID: {
    validation: schema.string(),
    default: '',
  },

  LEMONSQUEEZY_TEST_MODE: {
    validation: schema.boolean(),
    default: false,
  },

  // Software licensing: the Ed25519 key that signs offline license tokens
  // (`buddy license:keygen`), and the id apps look its public half up by.
  LICENSE_SIGNING_KEY: {
    validation: schema.string(),
    default: '',
  },

  LICENSE_SIGNING_KEY_ID: {
    validation: schema.string(),
    default: '',
  },

  MEILISEARCH_HOST: {
    validation: schema.string(),
    default: '',
  },

  MEILISEARCH_KEY: {
    validation: schema.string(),
    default: '',
  },

  FRONTEND_APP_ENV: {
    validation: schema.enum(['development', 'staging', 'production']),
    default: 'development',
  },

  FRONTEND_APP_URL: {
    validation: schema.string(),
    default: '',
  },

  // Where enumeration and scraping alerts go (#67, config/mapshq.ts `abuse`).
  // Empty: only the log and the chat channel, when one is configured.
  MAPSHQ_ABUSE_EMAIL: {
    validation: schema.string(),
    default: '',
  },

  // The passkey relying-party origin (#72, config/auth.ts), when the site is
  // not served from APP_URL's origin. Empty: APP_URL's.
  PASSKEY_ORIGIN: {
    validation: schema.string(),
    default: '',
  },

  // MapsHQ Tier 2 address store reader (#49, config/mapshq.ts `store`).
  MAPS_STORE_PATH: {
    validation: schema.string(),
    default: 'storage/maps/current',
  },

  MAPS_STORE_WORKERS: {
    validation: schema.number(),
    default: 2,
  },

  MAPS_STORE_MMAP_BYTES: {
    validation: schema.number(),
    default: 0,
  },

  MAPS_STORE_TIMEOUT_MS: {
    validation: schema.number(),
    default: 50,
  },

  // Ranking weights (#51, config/mapshq.ts `rank`; defaults match DEFAULT_RANK_WEIGHTS).
  MAPS_RANK_WEIGHT_NUMBER: {
    validation: schema.number(),
    default: 0.5,
  },

  MAPS_RANK_WEIGHT_DISTANCE: {
    validation: schema.number(),
    default: 0.3,
  },

  MAPS_RANK_WEIGHT_IMPORTANCE: {
    validation: schema.number(),
    default: 0.2,
  },

  MAPS_RANK_WEIGHT_AGREEMENT: {
    validation: schema.number(),
    default: 0.4,
  },

  MAPS_RANK_DISTANCE_HALF_KM: {
    validation: schema.number(),
    default: 25,
  },

  // The header value Cloudflare's edge stamps on every request and rpx
  // requires (#93, config/cloud.ts `compute.proxy.cdn`). Rotation is in DEPLOY.md.
  CDN_ORIGIN_SECRET: {
    validation: schema.string(),
    default: '',
  },

  // Key for the query hashes stored in place of raw queries (#112, config/mapshq.ts `privacy`).
  // Required in production; rotating it only breaks repeat-counting across the change.
  MAPS_QUERY_HASH_KEY: {
    validation: schema.string(),
    default: '',
  },

  // House-number interpolation reach (#50, config/mapshq.ts `resolve`).
  MAPS_RESOLVE_MAX_GAP_METERS: {
    validation: schema.number(),
    default: 300,
  },

  // Index build working directory and the pinned Overture release (#21, #22, config/mapshq.ts `build`).
  MAPS_BUILD_DIR: {
    validation: schema.string(),
    default: 'storage/maps/builds',
  },

  MAPS_OVERTURE_RELEASE: {
    validation: schema.string(),
    default: '2026-11-18.0',
  },

  // The TIGER/Line vintage (a year) for US address ranges (#28, `buddy maps:tiger`).
  MAPS_TIGER_VINTAGE: {
    validation: schema.string(),
    default: '2026',
  },

  // The OS Open Names release (YYYY-MM) for Great Britain's streets (#26).
  MAPS_OS_OPEN_NAMES_VERSION: {
    validation: schema.string(),
    default: '2026-10',
  },

  MAPS_US_NAD_VERSION: {
    validation: schema.string(),
    default: '2026-09-30',
  },

  // The snapshot (YYYY-MM-DD) of the address files US cities publish (#305).
  MAPS_US_CITIES_VERSION: {
    validation: schema.string(),
    default: '2026-12-26',
  },

  // The snapshot (YYYY-MM-DD) of the address files Canadian municipalities publish (#331).
  MAPS_CA_CITIES_VERSION: {
    validation: schema.string(),
    default: '2026-12-26',
  },

  // The snapshot (YYYY-MM-DD) of Northern Ireland's street gazetteer (#379).
  MAPS_NI_STREETS_VERSION: {
    validation: schema.string(),
    default: '2026-12-27',
  },

  // The snapshot (YYYY-MM-DD) of the United Kingdom's food hygiene register (#380).
  MAPS_FOOD_REGISTER_VERSION: {
    validation: schema.string(),
    default: '2026-12-27',
  },

  // The snapshot (YYYY-MM-DD) of Mexico's directory of businesses (#383).
  MAPS_DENUE_VERSION: {
    validation: schema.string(),
    default: '2026-12-27',
  },

  // The snapshot (YYYY-MM-DD) of the European cities' own address registers (#385).
  MAPS_EU_CITIES_VERSION: {
    validation: schema.string(),
    default: '2026-12-27',
  },

  // The snapshot (YYYY-MM-DD) of Ireland's valuation list (#381).
  MAPS_IE_VALUATION_VERSION: {
    validation: schema.string(),
    default: '2026-12-30',
  },

  // The week (YYYY-MM-DD) of Bavaria's landscape model for its streets (#25).
  MAPS_DE_BY_STREETS_VERSION: {
    validation: schema.string(),
    default: '2026-12-27',
  },

  MAPS_REFRESH_BUILDER: {
    validation: schema.enum(['local', 'remote']),
    default: 'local',
  },

  // What the benchmark machine measures (#6, #7; scripts/benchmark.sh): the instance type, the run and the published release.
  MAPS_BENCH_INSTANCE: {
    validation: schema.string(),
    default: '',
  },
  MAPS_BENCH_RUN: {
    validation: schema.string(),
    default: '',
  },
  MAPS_BENCH_RELEASE: {
    validation: schema.string(),
    default: '',
  },
  MAPS_BENCH_FROM: {
    validation: schema.string().optional(),
    default: '',
  },

  MAPS_BUILDER_MARKET: {
    validation: schema.string(),
    default: 'spot',
  },

  MAPS_DUCKDB_MEMORY_LIMIT: {
    validation: schema.string(),
    default: '',
  },

  MAPS_DUCKDB_MAX_TEMP: {
    validation: schema.string(),
    default: '',
  },

  MAPS_DUCKDB_THREADS: {
    validation: schema.string(),
    default: '',
  },

  // The cache store, which rate limits count in (#74, config/cache.ts):
  // Redis in production unless set: memory, redis, singlestore or sqlite.
  CACHE_DRIVER: {
    validation: schema.string(),
    default: '',
  },

  // Seconds between usage-meter writes (#75, config/mapshq.ts `metering`).
  MAPS_METERING_FLUSH_SECONDS: {
    validation: schema.number(),
    default: 10,
  },

  MAPS_METERING_LEASE_SIZE: {
    validation: schema.number(),
    default: 10,
  },

  // Request logs (#102, config/mapshq.ts `logging`): the share of ordinary answers
  // logged, the time past which every answer is, and the most lines a minute.
  MAPS_LOG_SAMPLE_RATE: {
    validation: schema.number(),
    default: 0.01,
  },
  MAPS_LOG_SLOW_MS: {
    validation: schema.number(),
    default: 60,
  },
  MAPS_LOG_MAX_PER_MINUTE: {
    validation: schema.number(),
    default: 6000,
  },

  // Tier 1 engine (#14, config/mapshq.ts `engine`).
  MAPS_ENGINE: {
    validation: schema.enum(['typesense', 'sqlite', 'meilisearch', 'memory']),
    default: 'memory',
  },
  // Where MAPS_ENGINE=sqlite keeps one file per release (config/mapshq.ts `sqlite`).
  MAPS_SQLITE_DIR: {
    validation: schema.string(),
    default: 'storage/maps/tier1',
  },
  // Build `tier1-<release>.sqlite` with every release (#224), so a host on
  // MAPS_ENGINE=sqlite adopts the file instead of importing; the builder sets it.
  MAPS_SQLITE_ARTIFACT: {
    validation: schema.boolean(),
    default: false,
  },

  // Release artifacts and the active-release pointer (#39, #41, config/mapshq.ts `artifacts`, `release`).
  MAPS_ARTIFACTS_PATH: {
    validation: schema.string(),
    default: 'storage/maps/releases',
  },

  MAPS_ARTIFACTS_BUCKET: {
    validation: schema.string(),
    default: '',
  },

  MAPS_ARTIFACTS_PREFIX: {
    validation: schema.string(),
    default: 'releases',
  },

  MAPS_ARTIFACTS_REGION: {
    validation: schema.string(),
    default: 'us-east-1',
  },

  MAPS_ARTIFACTS_ENDPOINT: {
    validation: schema.string(),
    default: '',
  },

  // The builder machine's commit, recorded in release manifests (#38, #39).
  MAPS_BUILDER_COMMIT: {
    validation: schema.string(),
    default: '',
  },

  // One run of the `index-build` job machine (#38, config/cloud.ts `jobMachines`), read when it
  // is launched: maps:build's --release, --countries (empty: every launch country) and upload.
  MAPS_BUILD_RELEASE: {
    validation: schema.string(),
    default: '',
  },
  MAPS_BUILD_COUNTRIES: {
    validation: schema.string(),
    default: '',
  },
  // The Overture release the builder machine stages from (#38); config.mapshq.build.overtureRelease when empty.
  MAPS_BUILD_OVERTURE: {
    validation: schema.string(),
    default: '',
  },

  MAPS_BUILD_UPLOAD: {
    validation: schema.string(),
    default: 'true',
  },
  // How many countries the builder machine builds at once (#369, scripts/index-build.sh).
  MAPS_BUILD_WORKERS: {
    validation: schema.string(),
    default: '3',
  },

  // MapsHQ Studio releases (#139, config/desktop.ts), set by the release workflow.
  STUDIO_VERSION: {
    validation: schema.string(),
    default: '',
  },
  STUDIO_BUILD_NUMBER: {
    validation: schema.string(),
    default: '',
  },
  APPLE_TEAM_ID: {
    validation: schema.string(),
    default: '',
  },
  DESKTOP_UPDATE_PUBLIC_KEY: {
    validation: schema.string(),
    default: '',
  },
  DESKTOP_UPDATE_FEED_URL: {
    validation: schema.string(),
    default: '',
  },

  // What signs, notarizes and uploads a Studio release (#139). Only
  // release-desktop.yml reads them: never sent to the box (config/cloud.ts).
  APPLE_CERTIFICATE_BASE64: {
    validation: schema.string(),
    default: '',
  },
  APPLE_CERTIFICATE_PASSWORD: {
    validation: schema.string(),
    default: '',
  },
  APP_STORE_CONNECT_API_KEY_ID: {
    validation: schema.string(),
    default: '',
  },
  APP_STORE_CONNECT_API_ISSUER_ID: {
    validation: schema.string(),
    default: '',
  },
  APP_STORE_CONNECT_API_KEY: {
    validation: schema.string(),
    default: '',
  },
  DESKTOP_UPDATE_PRIVATE_KEY: {
    validation: schema.string(),
    default: '',
  },
  STUDIO_AWS_ACCESS_KEY_ID: {
    validation: schema.string(),
    default: '',
  },
  STUDIO_AWS_SECRET_ACCESS_KEY: {
    validation: schema.string(),
    default: '',
  },

  // The builder's writer key, limited to the artifacts bucket (`bunx cloud job:setup index-build`).
  MAPS_BUILDER_AWS_ACCESS_KEY_ID: {
    validation: schema.string(),
    default: '',
  },
  MAPS_BUILDER_AWS_SECRET_ACCESS_KEY: {
    validation: schema.string(),
    default: '',
  },

  // Coverage round-trip QA (#43, config/mapshq.ts `coverage.roundTrip`).
  MAPS_COVERAGE_SAMPLE: {
    validation: schema.number(),
    default: 2000,
  },

  MAPS_COVERAGE_FAIL_GATE: {
    validation: schema.boolean(),
    default: false,
  },

  // Scheduled index refresh (#42, config/mapshq.ts `refresh`).
  MAPS_REFRESH_ENABLED: {
    validation: schema.boolean(),
    default: false,
  },

  MAPS_REFRESH_PUBLISH: {
    validation: schema.enum(['auto', 'approval']),
    default: 'approval',
  },

  MAPS_REFRESH_STALE_DAYS: {
    validation: schema.number(),
    default: 45,
  },

  MAPS_REFRESH_REPORT_EMAIL: {
    validation: schema.string(),
    default: '',
  },

  // A host of MapsHQ's own to deploy to instead of the shared HQ host, for a
  // restore (docs/runbooks/restore.md). Empty in normal operation.
  MAPS_RESTORE_HOST: {
    validation: schema.string(),
    default: '',
  },

  // Where operational alerts go (#96): CloudWatch alarms, budgets, failed
  // backups and host checks. The same two settings in every Stacks app, so
  // they all reach one inbox (alerts@stacksjs.com) and one Discord channel.
  ALERTS_EMAIL: {
    validation: schema.string(),
    default: '',
  },

  ALERTS_DISCORD_WEBHOOK_URL: {
    validation: schema.string(),
    default: '',
  },

  MAPS_BUILDER_HOURLY_COST: {
    validation: schema.number(),
    default: 0,
  },

  // Where the WAF's audit log is shipped (#66, config/security.ts `waf.forward`): a Guardian ingest URL and its token.
  MAPS_WAF_FORWARD_URL: {
    validation: schema.string(),
    default: '',
  },

  MAPS_WAF_FORWARD_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  MAPS_RELEASE_POINTER: {
    validation: schema.string(),
    default: 'storage/maps/current.json',
  },

  // Suggest request budget (#53, config/mapshq.ts `suggest`).
  MAPS_SUGGEST_DEADLINE_MS: {
    validation: schema.number(),
    default: 1500,
  },

  // Keyless public access to GET /v1/suggest (config/mapshq.ts `suggest.public`).
  MAPS_PUBLIC_SUGGEST_ENABLED: {
    validation: schema.boolean(),
    default: true,
  },

  MAPS_PUBLIC_SUGGEST_PER_HOUR: {
    validation: schema.number(),
    default: 60,
  },

  // Server time above which the search health checks StatusHQ polls report `slow` (#107, config/mapshq.ts `monitoring`).
  MAPS_MONITORING_BUDGET_MS: {
    validation: schema.number(),
    default: 120,
  },

  // The API site's address on the box, as the main site reaches it (config/cloud.ts sets it in production).
  API_URL: {
    validation: schema.string(),
    default: '',
  },

  // Where EvaluateSloJob asks the API site for readiness (#111); unset, `API_URL` + `/api/health/ready`.
  MAPS_SLO_READINESS_URL: {
    validation: schema.string(),
    default: '',
  },

  // Entries in the suggest and search result cache (#60, config/mapshq.ts `suggest.resultCache`); 0 turns it off.
  MAPS_RESULT_CACHE_ENTRIES: {
    validation: schema.number(),
    default: 50000,
  },

  // The IP database directory (#157, config/mapshq.ts `ip`).
  MAPS_IP_DIR: {
    validation: schema.string(),
    default: 'storage/maps/ip',
  },

  // Points of interest are in the active release (#145, config/mapshq.ts `poi`): `types=poi` is accepted.
  MAPS_POI_ENABLED: {
    validation: schema.boolean(),
    default: false,
  },

  // An IP2Location account download token (#157, config/mapshq.ts `ip`); empty reads the public LITE folder.
  MAPS_IP2LOCATION_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  // Typesense request budget (#46, config/mapshq.ts `typesense`).
  MAPS_TYPESENSE_MAX_IN_FLIGHT: {
    validation: schema.number(),
    default: 4,
  },
  MAPS_TYPESENSE_TIMEOUT_MS: {
    validation: schema.number(),
    default: 1500,
  },
  MAPS_TYPESENSE_QUEUE_TIMEOUT_MS: {
    validation: schema.number(),
    default: 300,
  },

  // Vector tile origin (`GET /v1/tiles.json`, config/mapshq.ts `tiles`).
  MAPS_TILES_URL: {
    validation: schema.string(),
    default: 'https://tiles.mapshq.org',
  },

  // The home page's live demo (#115, config/mapshq.ts `demo`): the publishable key
  // `buddy maps:demo-key` prints, and the API it calls when not production's.
  MAPS_DEMO_KEY: {
    validation: schema.string(),
    default: '',
  },
  MAPS_DEMO_API_URL: {
    validation: schema.string(),
    default: '',
  },

  // The public status page (#106, config/mapshq.ts `statusUrl`), linked from 5xx errors.
  MAPS_STATUS_URL: {
    validation: schema.string(),
    default: 'https://status.mapshq.org',
  },

  // The tiles Worker's key-status store (#159, config/mapshq.ts `tiles.keys`): a KV
  // namespace title on the Worker's Cloudflare account, the account id, and a token
  // with Workers KV Storage: Edit. Without the account id and token nothing is published.
  MAPS_TILE_KEYS_NAMESPACE: {
    validation: schema.string(),
    default: 'mapshq-tile-keys',
  },
  MAPS_TILE_KEYS_ACCOUNT_ID: {
    validation: schema.string(),
    default: '',
  },
  MAPS_TILE_KEYS_API_TOKEN: {
    validation: schema.string(),
    default: '',
  },

  // The API edge Worker's key store (#62, config/mapshq.ts `edge.keys`): a KV namespace
  // title on the Cloudflare account that runs the Worker (the one holding the
  // mapshq.org zone), the account id, and a token with Workers KV Storage: Edit. The
  // account and token fall back to the tiles key store's. Without them nothing is published.
  MAPS_EDGE_KEYS_NAMESPACE: {
    validation: schema.string(),
    default: 'mapshq-api-keys',
  },
  MAPS_EDGE_KEYS_ACCOUNT_ID: {
    validation: schema.string(),
    default: '',
  },
  MAPS_EDGE_KEYS_API_TOKEN: {
    validation: schema.string(),
    default: '',
  },
  // Path of the Firebase project's google-services.json for the companion app (#137,
  // config/mobile.ts): Android push needs it, and without it the app builds without push.
  ANDROID_GOOGLE_SERVICES_FILE: {
    validation: schema.string(),
    default: '',
  },
  // Deploy the API edge Worker on its routes (#62, config/cloud.ts `workers.apiEdge`), once
  // the deploy token may edit Workers routes and KV on the zone (docs/runbooks/edge-cache.md).
  MAPS_EDGE_WORKER: {
    validation: schema.boolean(),
    default: false,
  },
  // How long the edge keeps a suggest or search answer (#62, config/mapshq.ts `edge.cacheSeconds`); 0 keeps none.
  MAPS_EDGE_CACHE_SECONDS: {
    validation: schema.number(),
    default: 300,
  },

  // Tile usage (#160, config/mapshq.ts `tiles.usage`): the Analytics Engine dataset the
  // tiles Worker writes to, and a token with Account Analytics: Read on its account. The
  // account and token fall back to the key store's. Without them nothing is collected.
  MAPS_TILE_USAGE_DATASET: {
    validation: schema.string(),
    default: 'mapshq_tile_usage',
  },
  MAPS_TILE_USAGE_ACCOUNT_ID: {
    validation: schema.string(),
    default: '',
  },
  MAPS_TILE_USAGE_API_TOKEN: {
    validation: schema.string(),
    default: '',
  },
  MAPS_TILE_USAGE_LOOKBACK_HOURS: {
    validation: schema.number(),
    default: 3,
  },
  MAPS_TILE_USAGE_SETTLE_MINUTES: {
    validation: schema.number(),
    default: 5,
  },
  MAPS_TILE_USAGE_MAX_HOURS: {
    validation: schema.number(),
    default: 72,
  },

  // Tilequery (#168, config/mapshq.ts `tiles.query`): a publishable key with the `tiles`
  // scope that MapsHQ reads planet tiles with, and the zoom read (0: the archive's maxzoom).
  // Without the key, /v1/tilequery answers 503.
  MAPS_TILEQUERY_KEY: {
    validation: schema.string(),
    default: '',
  },
  MAPS_TILEQUERY_ZOOM: {
    validation: schema.number(),
    default: 0,
  },

  // Batch geocoding result directory (`POST /v1/batch`, config/mapshq.ts `batch`).
  MAPS_BATCH_DIR: {
    validation: schema.string(),
    default: 'storage/maps/batches',
  },

  // Regional replica cache & push invalidation (#99, config/mapshq.ts `replica`).
  MAPS_REGION: {
    validation: schema.string(),
    default: 'us-east-1',
  },
  MAPS_REPLICA_ROLE: {
    validation: schema.enum(['primary', 'replica']),
    default: 'primary',
  },
  MAPS_REPLICA_SECRET: {
    validation: schema.string(),
    default: '',
  },
  MAPS_REPLICA_URLS: {
    validation: schema.string(),
    default: '',
  },

  // Queue prefixes (`config/queue.ts`).
  QUEUE_FAILED_PREFIX: {
    validation: schema.string(),
    default: 'mapshq:failed',
  },
  QUEUE_BATCH_PREFIX: {
    validation: schema.string(),
    default: 'mapshq:batches',
  },
})

export default envSchema
