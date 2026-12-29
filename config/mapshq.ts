import { env } from '@stacksjs/env'

/** `APP_URL` as an origin, as `siteUrl()` reads it: emails link to the configured host, never a fixed one (#105). */
const appOrigin = ((raw: string): string => /^https?:\/\//.test(raw) ? raw : `https://${raw}`)(String(env.APP_URL ?? 'mapshq.org').replace(/\/+$/, ''))

/**
 * **MapsHQ** (#16): every search, data and API setting the app reads, as
 * `config.mapshq`.
 *
 * This is the server's own configuration. `config/maps.ts` belongs to the
 * framework (stacksjs/stacks#3564) and says which provider an app's maps
 * client calls, so MapsHQ keeps its settings in their own namespace
 * (stacksjs/stacks#3582). Application code reads `config.mapshq.*`, never
 * `process.env.MAPS_*`; tests/config/no-stray-env.test.ts holds that line.
 */
const mapshq = {
  /** Launch countries (North America, Europe, and Asia-Pacific), upper-case ISO 3166-1 alpha-2. */
  countries: [
    'US', 'CA', 'MX', 'GL',
    'AT', 'BE', 'CH', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FO', 'FR', 'HR', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'NL', 'NO', 'PL', 'PT', 'RS', 'SI', 'SK',
    'GB', 'IE', 'SE', 'HU', 'RO', 'GR', 'BG', 'CY', 'MT',
    'PH',
  ] as string[],

  /**
   * The Tier 1 street index behind `StreetIndex` (#14). `memory` holds the
   * documents in process (tests and the offline sample); `typesense` and
   * `meilisearch` are the production engines (#46); `sqlite` reads a file per
   * release through the page cache (`sqlite` below).
   */
  engine: env.MAPS_ENGINE ?? 'memory',

  /**
   * Tier 1 on SQLite (`app/Search/SqliteStreetIndex.ts`, MAPS_ENGINE=sqlite):
   * one `tier1-<release>.sqlite` per release in `dir`, matched by Typesense's
   * rules as `typesense` sets them and ranked by the contract's.
   */
  sqlite: {
    dir: env.MAPS_SQLITE_DIR ?? 'storage/maps/tier1',
    /**
     * Whether a build ships the release as `tier1-<release>.sqlite` too (#224):
     * a host on `sqlite` then adopts the file (`maps:publish`) instead of
     * importing it, so the import's time and memory stay on the builder.
     */
    artifact: env.MAPS_SQLITE_ARTIFACT ?? false,
    /** Words a prefix or a typo may stand for (Typesense `max_candidates`). */
    maxCandidates: 8,
    /** Matches each candidate query takes, most important first, before ranking. */
    candidates: 200,
    /** SQLite's own page cache per open release, in MiB; the OS page cache holds the rest. */
    cacheMb: 16,
    buckets: 6,
  },

  /** Build artifacts (#39): the local copy, and where releases are published. */
  artifacts: {
    /** Local directory holding downloaded or built releases. */
    path: env.MAPS_ARTIFACTS_PATH ?? 'storage/maps/releases',
    /** Bucket the builder publishes releases to; empty means local only. */
    bucket: env.MAPS_ARTIFACTS_BUCKET ?? '',
    /** Key prefix of releases inside the bucket. */
    prefix: env.MAPS_ARTIFACTS_PREFIX ?? 'releases',
    /**
     * Where a release the gate refused is kept, to look at and measure
     * (`maps:fetch --refused`): never published from here, and deleted after 30
     * days with everything else under `jobs/` (config/cloud.ts).
     */
    refusedPrefix: 'jobs/refused',
    /** What a build that failed had finished (#457), deleted after 30 days as well. */
    unfinishedPrefix: 'jobs/unfinished',
    /** Region of the bucket. */
    region: env.MAPS_ARTIFACTS_REGION ?? 'us-east-1',
    /** S3-compatible endpoint; empty for AWS S3. */
    endpoint: env.MAPS_ARTIFACTS_ENDPOINT ?? '',
    /** Releases kept in the bucket: the one `latest.json` names, the one before it, and one more (#39). */
    keep: 3,
  },

  /** The active release (#41): a file naming the release both tiers serve. */
  release: {
    /** Path of the release pointer file. */
    pointer: env.MAPS_RELEASE_POINTER ?? 'storage/maps/current.json',
    /** How often each API process checks the pointer for a new release, in milliseconds. */
    followMs: 1000,
    /** How long a replaced Tier 2 store stays open for requests that started on it. */
    drainMs: 30_000,
    /**
     * How long the release a swap replaced stays loaded in the engine, so
     * `buddy maps:rollback` is a pointer change; `PruneEngineReleasesJob` then
     * drops it. Every other inactive release is dropped at once: each holds a
     * full copy of the index in Typesense's memory.
     */
    keepPreviousHours: 24,
    /** Golden rows per country `maps:publish` asks the new release before switching to it. */
    canaryRows: 20,
    /** How long `maps:publish` waits for the API to report the new release before it gives up. */
    confirmTimeoutMs: 60_000,
    /** Whether a process asks for the most common first words itself when it starts serving a release (`app/Search/warm.ts`). */
    warm: env.APP_ENV === 'production',
  },

  /**
   * Readiness probes (#68, config/health.ts). Each probe gets `timeoutMs`, so
   * `/api/health/ready` answers within a second even when a dependency hangs,
   * and one answer is reused for `cacheMs`, so a load balancer polling every
   * second reaches Typesense and the Tier 2 workers at most that often.
   */
  health: {
    timeoutMs: 800,
    cacheMs: 2000,
  },

  /**
   * Synthetic checks for StatusHQ (#107, app/Health/monitoring.ts). StatusHQ
   * judges a check by its status code, so each answers 200 when what it checks
   * is right and 503 when it is not:
   *
   * - `GET /api/health/data`: the live release, its build date and counts per
   *   country; 503 with no release, or one older than `refresh.staleDays`.
   * - `GET /api/health/search/<region>`: one of `queries[region]` in turn
   *   through the search pipeline; 503 unless its expected result is in the
   *   top `maxRank` (default 3). Over `budgetMs` it is reported as `slow`,
   *   not as down. One route per region, so probes from North America and
   *   Europe report separately.
   * - `GET /api/health/tiles`: the latest tile check (#170); 503 when it found
   *   the tiles failed or stale, or when no check ran in
   *   `tileCheckMaxAgeMinutes`.
   *
   * These run in this process and bill nobody, so probe traffic never appears
   * in usage, billing or scraping detection. Expectations are text the
   * result must contain (compared folded) or a feature id, as in the
   * golden-query files. The Europe queries are rows of `tests/golden/fr.jsonl`;
   * the North America ones are landmarks whose addresses every US build has,
   * so that probe stays at 503 until a release with US data is live.
   */
  monitoring: {
    /**
     * The bearer secret StatusHQ's webhook notification channel sends to
     * `POST /api/webhooks/statushq`, which pushes each incident to the
     * companion app (#137). Empty turns the endpoint off (503).
     */
    webhookSecret: env.STATUSHQ_WEBHOOK_SECRET ?? '',
    budgetMs: env.MAPS_MONITORING_BUDGET_MS ?? 120,
    tileCheckMaxAgeMinutes: 150,
    queries: {
      na: [
        { q: '1600 pennsylvania avenue nw washington', countries: ['US'], expectText: '1600 Pennsylvania Avenue' },
        { q: '350 5th ave new york', countries: ['US'], expectText: '350 5th Avenue' },
      ],
      eu: [
        { q: '12 rue jadin paris', countries: ['FR'], expectText: '12 Rue Jadin' },
        { q: '9 rue de prony paris', countries: ['FR'], expectText: '9 Rue de Prony' },
      ],
    } as Record<string, Array<{ q: string, countries?: string[], proximity?: { lat: number, lng: number }, expectText?: string, expectId?: string, maxRank?: number }>>,
  },

  /**
   * Service-level objectives and their alerts (#111, `app/Slo/slo.ts`,
   * docs/operations/slo.md). Every five minutes `EvaluateSloJob` asks the API
   * site whether it is ready and reads the five-minute request windows
   * (`request_windows`, written beside `request_stats`). A window counts as
   * wholly bad when the API was not ready or did not answer, or when nothing
   * was evaluated for it (the scheduler or the box was down); otherwise its
   * share of 5xx answers is its badness.
   *
   * The availability objective is the one a single box can meet across an
   * unplanned restart (ADR 0002): 99.5% allows about 3.6 hours a month, and a
   * Typesense rebuild takes 20 to 70 minutes until degraded mode (#9) exists.
   */
  slo: {
    /** Where the API site answers readiness: the `api` site's own address on the box in production (`API_URL`). */
    readinessUrl: env.MAPS_SLO_READINESS_URL || (env.API_URL ? `${String(env.API_URL).replace(/\/+$/, '')}/api/health/ready` : ''),
    readinessTimeoutMs: 3000,
    windowMinutes: 5,
    /** Monthly availability of `/v1`, in percent. */
    availabilityTarget: 99.5,
    /** Server-side `/v1/suggest` latency objectives, in milliseconds. */
    suggestP95Ms: 60,
    suggestP50Ms: 20,
    /**
     * Burn-rate alerts: the share of the month's error budget a window spends,
     * over two windows at once so a blip that is already over does not page.
     * Fast: 2% of the budget in an hour. Slow: 5% in six hours.
     */
    burn: {
      fast: { rate: 14.4, longMinutes: 60, shortMinutes: 5 },
      slow: { rate: 6, longMinutes: 360, shortMinutes: 30 },
    },
    /** A window with fewer requests than this is judged by readiness alone: two errors in three requests is not an outage. */
    minRequests: 20,
    /** The p95 alert: suggest's p95 over this many minutes, once it had at least `latencyMinRequests` requests. */
    latencyMinutes: 30,
    latencyMinRequests: 200,
    /** The queue alert: a job ready to run has waited longer than this. */
    queueBacklogMinutes: 15,
    /** Five-minute request windows and SLO checks are kept this long: the monthly SLA run and review read the previous month. */
    retentionDays: 90,
  },

  /**
   * MapsHQ's own traffic on `/v1`: keys carrying the `internal` scope (status
   * probes, `buddy maps:load`/`maps:loadtest`, `buddy maps:internal-key`) and
   * teams flagged `internal-account` (#113). They are never capped by their
   * team's plan rate, so a load test measures the pipeline rather than the
   * limiter (#61); this bound stays so a runaway probe cannot take the box.
   */
  internal: {
    perSecond: 200,
  },

  /**
   * Enumeration and scraping detection (#67, `app/Security/enumeration.ts`).
   * Each key's queries are reduced to counters per window (hashed prefixes,
   * lengths, number and proximity cells, never the text), and a scheduled
   * job scores every window that had enough traffic.
   */
  abuse: {
    windowMinutes: 10,
    /** Windows with fewer requests than this are not scored: too little to tell a pattern. */
    minRequests: 100,
    /** How much each signal (0 to 1) adds to the score (capped at 1). */
    weights: {
      /** Most requests start with a 3-character prefix not seen before in the window. */
      distinctPrefixes: 0.35,
      /** Successive prefixes step through the alphabet. */
      prefixSequence: 0.35,
      /** Consecutive house numbers on the same street text. */
      houseNumberWalk: 0.6,
      /** The proximity point moves on almost every request. */
      proximitySweep: 0.35,
      /** Suggest calls without a session token and with no retrieve. */
      noSession: 0.15,
    },
    thresholds: {
      /** Recorded and the team alerted. */
      flag: 0.5,
      /** The key's rate limit tightens for `throttle.minutes`. */
      throttle: 0.7,
    },
    throttle: { perSecond: 1, minutes: 60 },
    /** Throttled windows in a row before the key is suspended pending review. */
    suspendAfter: 3,
    /** Alerts to the MapsHQ team: an address, plus the chat channel when one is configured. */
    alertEmail: env.MAPSHQ_ABUSE_EMAIL || '',
  },

  /** Public ids across releases (#58, `app/Search/redirects.ts`). */
  ids: {
    /**
     * How long a removed feature's id answers 410 `gone` before it is
     * forgotten and answers 404 (ADR 0004's grace period). Ids of merged
     * features keep redirecting to their successor for good.
     */
    tombstoneDays: 365,
  },

  /** `GET /v1/suggest` (#53, `app/Search/suggest.ts`). */
  suggest: {
    /** Shorter queries (after trimming) return no results rather than an error. */
    minLength: 2,
    /** Longest accepted `q`, in characters (ADR 0004). */
    maxLength: 200,
    /**
     * Budget for one request; Tier 1 gets what is left of it. A hard wall,
     * not the latency target (ADR 0001: p50 under 20 ms, p95 under 60 ms,
     * checked nightly by `maps:loadtest`): a broad two-token prefix such as
     * "main st" takes 150 to 210 ms in Typesense 30.2 at 15.5M documents
     * (#6), and a common word alone ("via", "calle") longer still, which is why
     * those are asked for ahead (`release.warm`). Overload is shed sooner, by
     * `typesense.queueTimeoutMs`.
     */
    deadlineMs: env.MAPS_SUGGEST_DEADLINE_MS ?? 1500,
    /** Tier 1 hits fetched per reading of the query, before ranking. */
    candidatesPerHypothesis: 20,
    /** Streets probed in Tier 2 per reading that carries a house number (ADR 0001 / B5). */
    probeStreets: 5,
    /**
     * Keyless public access to `GET /v1/suggest`: unauthenticated callers get a
     * small hourly per-IP allowance to try address typeahead before signing up
     * for an API key. Once spent, the endpoint answers 429 `rate_limited` with
     * `signup_url` and `upgrade_url`.
     */
    public: {
      enabled: env.MAPS_PUBLIC_SUGGEST_ENABLED ?? true,
      perHour: env.MAPS_PUBLIC_SUGGEST_PER_HOUR ?? 60,
      signupUrl: 'https://mapshq.org/register',
    },
    /**
     * The in-process result cache for `/v1/suggest` and `/v1/search` (#60,
     * `app/Search/ResultCache.ts`): answers keyed on the normalized query, its
     * parameters and the release, so a prefix many people type reaches the
     * engine once. `maxEntries: 0` turns it off. Each API process has its own.
     */
    resultCache: {
      maxEntries: env.MAPS_RESULT_CACHE_ENTRIES ?? 50000,
      /** Bytes of JSON kept, at most (estimated as two bytes per character). */
      maxBytes: 64 * 1024 * 1024,
      /** How long an answer is kept; also how long an edited credit line can take to show. */
      ttlSeconds: 300,
      /** How often hit, miss and eviction counts are logged while there is traffic. */
      logIntervalSeconds: 300,
    },
  },

  /**
   * Tier 1 on Typesense (#46, `app/Search/TypesenseStreetIndex.ts`): the search
   * parameters of ADR 0001, here so tuning needs no code change. Field weights
   * follow `query_by` (name, name_alt, locality, postcodes, region).
   */
  typesense: {
    queryByWeights: [8, 6, 4, 4, 2],
    numTypos: 1,
    minLen1Typo: 5,
    typoTokensThreshold: 1,
    maxCandidates: 8,
    /**
     * A one-letter last word after whole words ("hopeman c", "westfield d"):
     * Typesense expands the letter into indexed words and intersects each
     * with the rest, 300 to over 1,500 ms at 15.5M documents with any
     * `max_candidates` (#6, #262). The words before it are searched instead, as
     * whole words, and the hits with a word starting with the letter are kept.
     * Pages of `letterHintDepth` hits (at most 50, the most a page of this
     * Typesense answers), up to `letterHintPages` of them. When the words match
     * more than that ("westfield", 5,031), the first page is used if it holds
     * `letterHintEnough` names the letter starts a word of ("28th s" and its
     * 28th Streets, #230): the most results an answer shows. Otherwise the
     * words are searched once more with the letter as a filter, over the
     * `maxCandidates` most common words that start with it: at 6M documents
     * 50 to 450 ms, where three more pages took up to 3,400 ms.
     */
    letterHintEnough: 10,
    letterHintDepth: 50,
    letterHintPages: 4,
    /**
     * Two letters (`elm st`): the other pages of names are asked for only when
     * the first took the engine at most this many milliseconds. `elm` takes 60,
     * `rue` 800, and there the search as typed is no slower than three more.
     */
    letterHintPageMs: 100,
    perPage: 20,
    /**
     * The most hits the server answers per page, its `max-per-page` flag in
     * config/cloud.ts: past it a search is refused, so a longer one is asked in
     * pages.
     */
    maxPerPage: 50,
    /**
     * Typesense's own cutoff; 0 sends none. Typesense 30.2 answers a search that reaches it
     * with HTTP 408 and no results (seen with `highlight_fields: none`), not the partial
     * results it documents, so the latency bound is `timeoutMs` until that changes.
     */
    searchCutoffMs: 0,
    textMatchType: 'max_weight' as 'max_weight' | 'sum_score',
    /** Text-match bands before distance and importance break ties. */
    buckets: 6,
    /** Distances within this many km of each other sort as equal, so importance can decide. */
    geoPrecisionKm: 3,
    /**
     * The longest a call Typesense is working on is waited for before it is
     * reported slow (`IndexTimeoutError`, shed with 503); see `suggest.deadlineMs`.
     * Giving up sooner saves nothing: the engine finishes the search anyway.
     */
    timeoutMs: env.MAPS_TYPESENSE_TIMEOUT_MS ?? 1500,
    /** The longest a call waits for its turn (`maxInFlight`). Past this the engine is overloaded, and the call is shed the same way. */
    queueTimeoutMs: env.MAPS_TYPESENSE_QUEUE_TIMEOUT_MS ?? 300,
    /**
     * How long Typesense keeps an answer (it holds the 1,000 used last). A
     * release never changes once it serves, and the next one is another
     * collection, so an answer stays right for as long as it is asked for.
     */
    cacheTtlSeconds: 86_400,
    /**
     * Answers that took Typesense at least this many milliseconds are kept in
     * the API as well: its own cache forgets them after 1,000 others, however
     * long they took (#343). At most so many of them, and
     * so many bytes, compressed.
     */
    costlyMs: 20,
    costlyEntries: 20_000,
    costlyBytes: 64 * 1024 * 1024,
    /**
     * They are written to this file in the release's directory too, and the
     * next version begins with them (#393). Where `release.warm` is on.
     */
    costlyFile: 'engine-answers.sqlite',
    /** After this they are asked for again, in case the engine itself was updated. */
    costlyMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
    /**
     * Calls to Typesense at once from this process; past it they wait their
     * turn within `queueTimeoutMs` (#6). About the engine's cores: more at once
     * answers fewer a second. 0 sends every call at once.
     */
    maxInFlight: env.MAPS_TYPESENSE_MAX_IN_FLIGHT ?? 4,
  },

  /** Support (#127). */
  support: {
    /** Where customers write; shown to API callers of a suspended account. */
    email: 'support@mapshq.org',
    /**
     * When a person answers (#108), shown on /support and in the dashboard's
     * support launcher: weekdays, between these times in `timezone`.
     */
    hours: { from: '09:00', to: '18:00', timezone: 'UTC' },
    /** How many business days a first reply takes at most. */
    replyBusinessDays: 1,
  },

  /** The public coverage page (#128). */
  coverage: {
    /** Where "report a coverage problem" goes, until corrections have their own queue (#152). */
    reportUrl: 'mailto:support@mapshq.org?subject=Coverage%20problem',
    /**
     * A country whose address points fall by more than this fraction against
     * the previous published build is flagged as a regression on the admin
     * coverage table (#126).
     */
    regressionDrop: 0.02,
    /**
     * Round-trip QA (#43, app/Coverage/roundTrip.ts), run by the release gate
     * on every build: `sample` records per country, typed the way people type
     * them, must come back through suggest. Thresholds are the share found
     * first (`top1`) and in the top five (`top5`), on the full form, per
     * level. A country below its threshold, or whose level the round trip does
     * not bear out, is flagged in gate.md and coverage.json; with `failGate`
     * it blocks the release.
     */
    roundTrip: {
      sample: Number(env.MAPS_COVERAGE_SAMPLE ?? 2000),
      seed: 1,
      failGate: env.MAPS_COVERAGE_FAIL_GATE ?? false,
      thresholds: {
        rooftop: { top1: 0.9, top5: 0.97 },
        interpolated: { top1: 0.85, top5: 0.95 },
        street: { top1: 0.85, top5: 0.95 },
        postcode: { top1: 0.9, top5: 0.98 },
        place: { top1: 0.8, top5: 0.95 },
      },
    },
  },

  /** The dashboard playground (#124). */
  playground: {
    /** Requests per second one signed-in member may send; typing is debounced, so this is generous. */
    perSecond: 10,
  },

  /**
   * The home page's live demo (#115). `key` is a publishable key that
   * `buddy maps:demo-key` makes, restricted to `origins`; until it is set the
   * page shows an illustration instead. Every visitor shares the key, so its
   * budget is per visitor (by address) rather than per key, at `perSecond`.
   * A demo session that starts is counted as the `demo_query` product event
   * (#103), without its text.
   */
  demo: {
    key: env.MAPS_DEMO_KEY ?? '',
    /** The API the demo calls; the ts-maps client's own default (production) when empty. */
    apiUrl: env.MAPS_DEMO_API_URL ?? '',
    origins: ['https://mapshq.org', 'https://www.mapshq.org'] as string[],
    /** The demo waits 250 ms after a keystroke, so typing sends at most four a second; one spare. */
    perSecond: 5,
  },

  /** API keys (#70): how long a rotated key keeps working, so clients move without an outage. */
  keys: {
    /** The overlap a rotation gets when it names none. */
    rotationOverlapSeconds: 24 * 60 * 60,
    /** The overlaps a member may choose when rotating (#122): none, an hour, a day, a week. */
    rotationOverlapChoices: [0, 60 * 60, 24 * 60 * 60, 7 * 24 * 60 * 60],
    /** Keys per project, a bound on abuse rather than a plan limit. */
    maxPerProject: 50,
    /**
     * Requests per minute one client address may make to `/v1` with a missing,
     * unknown, revoked or expired key, across every process (#74). Past it
     * the answer is `rate_limited` instead of the 401, so guessing keys or
     * hammering without one costs no more than a key-check each.
     */
    refusedPerMinute: 30,
  },

  /**
   * Usage metering (#75, app/Billing/meter.ts): how often buffered units are
   * written. A hard crash loses at most this much; a graceful stop loses
   * nothing. It is also how long a quota unit leased by one process and not
   * spent there stays unavailable to the others (#80).
   */
  metering: {
    flushSeconds: env.MAPS_METERING_FLUSH_SECONDS ?? 10,
    /**
     * Quota units a process takes from the shared count at once (#80). Every
     * box admits against the primary's Redis, so limits hold across all of
     * them; a regional replica (#99) reaches it over its private link and
     * takes larger blocks, so few requests wait on a round trip across the
     * Atlantic. A block not spent is unavailable to others for one flush.
     */
    leaseSize: env.MAPS_METERING_LEASE_SIZE ?? 10,
  },

  /**
   * Request logs (#102, app/Support/requestLog.ts, docs/operations/logging.md):
   * one structured line per `/v1` answer to LogHQ, channel `mapshq`. Every
   * error and every answer slower than `slowMs` (the suggest p95 budget) is
   * logged; other answers, 429s among them, one in `1 / sampleRate`. A line
   * never holds the query, only `redactQuery`'s hash, length and shape, unless
   * staff turned on `debug-query-logging` for the team. At most `maxPerMinute`
   * lines a minute leave a process; the rest are counted as dropped.
   */
  logging: {
    sampleRate: env.MAPS_LOG_SAMPLE_RATE ?? 0.01,
    slowMs: env.MAPS_LOG_SLOW_MS ?? 60,
    maxPerMinute: env.MAPS_LOG_MAX_PER_MINUTE ?? 6000,
  },

  /**
   * Monthly allowances (#80, app/Billing/policy.ts). A plan without overage
   * (Free) is refused once its allowance is spent; a paid plan is served and
   * bills the overage (#79).
   */
  billing: {
    /**
     * Where Stripe sends a customer back to after checkout and the portal: the
     * dashboard's billing page (#123), with `?checkout=success` or
     * `?checkout=cancelled` after a checkout.
     */
    returnPath: '/dashboard/billing',
    /**
     * Stripe Tax on checkouts. Off until MapsHQ is registered to collect tax
     * where it sells and Stripe Tax is set up (#82); tax ids are collected
     * either way.
     */
    automaticTax: false,
  },

  quota: {
    /**
     * Share of the Free allowance still served past it, in percent. ADR 0005
     * gives Free a hard cap with no grace.
     */
    freeGracePercent: 0,
    /** Where a refused team is sent to upgrade: the pricing page (#116). */
    upgradeUrl: `${appOrigin}/pricing`,
    /**
     * Percent of a meter's allowance at which owners and billing members are
     * emailed, once each per period (#81). The last is the allowance itself
     * and is always sent; a team may turn the earlier ones off.
     */
    noticeThresholds: [80, 100] as number[],
    /** Where a notice links: the dashboard's billing page (#123), on the configured app URL (#105). */
    billingUrl: `${appOrigin}/dashboard/billing`,
  },

  /** `GET /v1/usage` (#83, app/Billing/usage.ts). */
  usage: {
    /** How long a team's report is reused, so polling it stays cheap. */
    cacheSeconds: 5,
  },

  /** Billing sessions (ADR 0004): suggests sharing a `session_token`. */
  session: {
    /** Suggest calls in one session; the next one starts a new session. */
    maxSuggests: 50,
    /** A session ends after this long without a call. */
    idleSeconds: 120,
  },

  /**
   * IP geolocation (#157, ADR 0010, `GET /v1/ip`): the IP database built by
   * `RefreshIpDatabaseJob` from IP2Location LITE and DB-IP Lite
   * (app/Data/Ip/refresh.ts), and the lookup that answers from it.
   */
  ip: {
    /** Databases (`ip-<release>.sqlite`), their pointer (`current.json`) and the downloads while a refresh runs. */
    dir: env.MAPS_IP_DIR ?? 'storage/maps/ip',
    /**
     * An IP2Location account download token, which IP2Location's README asks
     * official copies to come through. Without one the refresh reads the
     * public LITE folder, which publishes an MD5 beside each file.
     */
    ip2locationToken: env.MAPS_IP2LOCATION_TOKEN ?? '',
    /** How long a client may keep an answer, in seconds: the data changes twice a month. */
    maxAgeSeconds: 86400,
    /** Without `proximity` or a trusted `CF-IPCountry`, `/v1/suggest` biases towards the country of the caller's address. */
    biasSuggest: true,
  },

  /**
   * Points of interest (#145): Overture places as Tier 1 documents of kind
   * `poi` (app/Data/Pois.ts, `buddy maps:pois`), found with `types=poi` on
   * suggest, search and reverse. The cut-off below keeps Tier 1 inside the
   * memory budget of ADR 0001 (docs/benchmarks/poi.md).
   */
  poi: {
    /** The active release carries `pois-*.jsonl[.zst]` files: only then is `types=poi` accepted. */
    enabled: env.MAPS_POI_ENABLED ?? false,
    /** A request without `types` gets points of interest too. Off: they are asked for with `types=poi`, so address autocomplete is unchanged. */
    inDefaultTypes: false,
    /** Build: places below this Overture confidence are never kept. */
    minConfidence: 0.6,
    /** Build: at most this many documents in a release, the most important first. */
    maxDocuments: 4_000_000,
    /** Category search (#151, "pharmacy near me"): places farther than this from `proximity` are not answered. */
    maxCategoryRadiusMeters: 25_000,
  },

  /**
   * The Tier 2 address store reader (#49, `app/Search/AddressStore.ts`): where
   * the active release lives, how many workers hold its read-only handles, and
   * how long a request may wait for them before it degrades to street level.
   */
  store: {
    /** A release directory of `addr-<shard>.sqlite` files with their manifests, or one such file; used only when the release pointer names no release (`buddy maps:load`). */
    path: env.MAPS_STORE_PATH ?? 'storage/maps/current',
    /** Workers holding read-only SQLite handles. Lookups never run on the main thread. */
    workers: env.MAPS_STORE_WORKERS ?? 2,
    /** SQLite `mmap_size` per handle; 0 reads through the page cache with pread. */
    mmapBytes: env.MAPS_STORE_MMAP_BYTES ?? 0,
    /** Budget for one request's lookups before the result is `unavailable`. */
    timeoutMs: env.MAPS_STORE_TIMEOUT_MS ?? 50,
    /** The same for a reverse lookup: it reads the files of several countries, and nobody is typing (#240). */
    reverseTimeoutMs: 500,
    /**
     * Budget for one degraded-mode search (ADR 0002), answered by the
     * prefix index's own worker while the engine is down or slow; past it
     * the request is shed with 503 rather than left waiting on the disk. A
     * slow engine has it asked 600 ms into the request, so both give up at
     * two seconds (#41).
     */
    prefixTimeoutMs: 1400,
    /**
     * How many of those searches may run at once in one API process. The
     * index answers from the disk, so a rare slow one (a single letter) would
     * otherwise hold up every search behind it. Workers past the first start
     * only when the engine is down and the others are busy.
     */
    prefixWorkers: 3,
  },

  /** Private per-project address overlays (#153, `app/Search/Overlay/OverlayLookup.ts`). */
  overlays: {
    /** Relevance score assigned to exact/prefix overlay matches so they rank above shared hits. */
    boost: 0.98,
    /** Maximum rows accepted in one bulk CSV/JSON import call. */
    maxImportRows: 5_000,
  },

  /** Address corrections (`POST /v1/feedback`, #152, `app/Data/Corrections.ts`). */
  corrections: {
    /** Maximum correction submissions per API key in a rolling hour. */
    maxPerKeyPerHour: 20,
    /** Identical submissions from one key in 24 h that trigger abuse flagging and throttling. */
    bulkDuplicateThreshold: 3,
  },

  /** Shared `/v1` request parameters (#57, `app/Search/params.ts`). */
  params: {
    maxCountries: 10,
    maxLimit: 10,
    defaultLimit: 5,
  },

  /** Address-level reverse geocoding (`GET /v1/reverse`, #140, `app/Search/reverse.ts`). */
  reverse: {
    /** Default search radius around the coordinate for Tier 2 address points, in metres. */
    defaultRadiusMeters: 75,
    /** Largest `radius` accepted on `GET /v1/reverse`, in metres. */
    maxRadiusMeters: 1000,
    /** Fallback search radius for nearest street centroid when no address is within `radius`. */
    streetFallbackMeters: 250,
    /** Fallback search radius for nearest place when neither address nor street is found. */
    placeFallbackMeters: 25_000,
  },

  /**
   * Final ranking weights (#51, `app/Search/rank.ts`). Inside one text-match
   * tier, the blend of house-number hit, closeness and importance orders
   * results; the defaults are `DEFAULT_RANK_WEIGHTS`.
   */
  rank: {
    number: env.MAPS_RANK_WEIGHT_NUMBER ?? 0.5,
    distance: env.MAPS_RANK_WEIGHT_DISTANCE ?? 0.3,
    importance: env.MAPS_RANK_WEIGHT_IMPORTANCE ?? 0.2,
    /** Agreement with the query's own words: the name as a phrase, the document's own locality named (rank.ts). */
    agreement: env.MAPS_RANK_WEIGHT_AGREEMENT ?? 0.4,
    distanceHalfKm: env.MAPS_RANK_DISTANCE_HALF_KM ?? 25,
    importanceCeiling: 1_000_000,
    buckets: 6,
  },

  /**
   * Privacy (#112, docs/privacy/data-inventory.md). Queries are stored only as
   * `redactQuery` output keyed by `queryHashKey`. Each retention value has
   * its unit in its name; app/Support/retention.ts and the prune jobs enforce
   * them, and the privacy policy and DPA print them.
   */
  privacy: {
    queryHashKey: env.MAPS_QUERY_HASH_KEY ?? '',
    retention: {
      /** Request logs: the local daily log files (config/logging.ts `retentionDays`) and the LogHQ project. */
      requestLogsDays: 30,
      /** How long an HQ connect code can be approved (app/Hq/service.ts); expired ones are pruned daily. */
      connectCodesMinutes: 15,
      batchFilesDays: 7,
      /**
       * The latest a closed account's data is gone, as the policy states it.
       * Deleting a team erases its data at once and a daily sweep removes
       * anything that landed after (app/Support/retention.ts).
       */
      closedAccountDays: 30,
      auditLogDays: 365,
      abuseSignalsDays: 365,
    },
  },

  /**
   * Golden-query suite (#59, `app/Search/golden.ts`): minimum recall@1 on clean
   * full addresses and on one-typo variants, and how far a country may fall
   * below its committed baseline (tests/golden/baseline.json) before failing.
   */
  golden: {
    /** Where the `<cc>.jsonl` files live: what the release gate, the canary and the coverage examples read. */
    dir: 'tests/golden',
    thresholds: { clean: 0.95, typo: 0.85 },
    tolerance: 0.01,
  },

  /** House-number resolution (#50, `app/Search/resolveHouseNumber.ts`). */
  resolve: {
    /** Same-parity neighbours, or a range's two ends, further apart than this are not interpolated between. */
    maxInterpolationGapMeters: env.MAPS_RESOLVE_MAX_GAP_METERS ?? 300,
  },

  /**
   * The index build (#21, #37): `dir` holds one working directory per build
   * (`<dir>/<release>/stage`, `.../conflate`, `.../streets`); `overtureRelease`
   * pins the Overture release every Overture source is staged from (#22).
   */
  build: {
    dir: env.MAPS_BUILD_DIR ?? 'storage/maps/builds',
    overtureRelease: env.MAPS_OVERTURE_RELEASE ?? '2026-11-18.0',
    /** The Census TIGER/Line vintage whose US address ranges `maps:tiger` stages (#28). */
    tigerVintage: env.MAPS_TIGER_VINTAGE ?? '2026',
    /**
     * The OS Open Names release (`YYYY-MM`) Great Britain's streets are staged
     * from (#26). OS serves only its latest release, so a build fails, naming
     * the newer one, once this is no longer it.
     */
    osOpenNamesVersion: env.MAPS_OS_OPEN_NAMES_VERSION ?? '2026-10',
    /**
     * The USDOT NAD compile (`YYYY-MM-DD`) US addresses are staged from (#23).
     * USDOT serves only its latest compile, so a build fails, naming the newer
     * one, once this is no longer it.
     */
    usNadVersion: env.MAPS_US_NAD_VERSION ?? '2026-09-30',
    /**
     * The snapshot (`YYYY-MM-DD`) of the address files US cities publish
     * themselves (#305). The first build that asks for one takes the cities'
     * files as they are and keeps them; a changed list of cities needs a new one.
     */
    usCitiesVersion: env.MAPS_US_CITIES_VERSION ?? '2026-12-26',
    /** The same for the address files Canadian municipalities publish themselves (#331). */
    caCitiesVersion: env.MAPS_CA_CITIES_VERSION ?? '2026-12-26',
    /** The same for Northern Ireland's street gazetteer (#379). */
    niStreetsVersion: env.MAPS_NI_STREETS_VERSION ?? '2026-12-27',
    /** The same for the food hygiene register, whose addresses give house numbers (#380). */
    foodRegisterVersion: env.MAPS_FOOD_REGISTER_VERSION ?? '2026-12-27',
    /** The same for Mexico's directory of businesses (#383). */
    denueVersion: env.MAPS_DENUE_VERSION ?? '2026-12-27',
    /** The same for the European cities' own address registers (#385). */
    euCitiesVersion: env.MAPS_EU_CITIES_VERSION ?? '2026-12-27',
    /** The same for Ireland's valuation list, its streets and houses (#381, app/Data/IrishValuation.ts). */
    irishValuationVersion: env.MAPS_IE_VALUATION_VERSION ?? '2026-12-28',
    /**
     * The week (`YYYY-MM-DD`) of Bavaria's landscape model its streets are
     * staged from (#25). The state serves only the latest, new every Sunday; the
     * first build of a week keeps its prepared copy (app/Data/KeptSources.ts),
     * so later builds can pin it.
     */
    bavariaStreetsVersion: env.MAPS_DE_BY_STREETS_VERSION ?? '2026-12-20',
    /**
     * Each DuckDB process's memory, spill and threads (`8GB`, `200GB`, `16`).
     * Empty keeps the small-host defaults in app/Data/duckdb.ts; the index
     * builder (#38) sets them from the machine it runs on.
     */
    duckdb: {
      memoryLimit: String(env.MAPS_DUCKDB_MEMORY_LIMIT ?? ''),
      maxTemp: String(env.MAPS_DUCKDB_MAX_TEMP ?? ''),
      threads: String(env.MAPS_DUCKDB_THREADS ?? ''),
    },
    /** The commit the builder machine (#38) runs, recorded in each release's manifest; empty reads it from git. */
    commit: env.MAPS_BUILDER_COMMIT ?? '',
  },

  /**
   * The scheduled refresh (#42, app/Data/Refresh.ts). Once a day the scheduler
   * looks for an Overture release newer than the newest one a build was pinned
   * to and, when there is one, builds it on the builds queue and gates it.
   * `publish: 'auto'` uploads a release that passes and moves `latest.json`;
   * `'approval'` keeps it local until `buddy maps:gate --release <id>`.
   * Every build gets a report, mailed to `reportEmail` when it is set; no
   * successful build in `staleDays` raises an alert there.
   */
  refresh: {
    enabled: env.MAPS_REFRESH_ENABLED ?? false,
    publish: env.MAPS_REFRESH_PUBLISH ?? 'approval',
    staleDays: Number(env.MAPS_REFRESH_STALE_DAYS ?? 45),
    // Build reports, SLO pages and tile alerts (`sendToOps`): the alerts
    // address unless refreshes have one of their own, so a page is never
    // dropped for want of the second.
    reportEmail: env.MAPS_REFRESH_REPORT_EMAIL || env.ALERTS_EMAIL || '',
    /**
     * Where a refresh builds: `remote`, the rented builder machine (#38,
     * app/Data/RemoteBuild.ts), as production does; `local`, this process's
     * own queue, for development.
     */
    builder: env.MAPS_REFRESH_BUILDER ?? 'local',
    /** What an hour of the builder machine (#38) costs, in US dollars, for the report's cost line; 0 leaves cost out. */
    builderHourlyCost: Number(env.MAPS_BUILDER_HOURLY_COST ?? 0),
    /** The public Overture bucket, listed (anonymously) to find new releases. */
    overtureBucketUrl: 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com',
  },

  /**
   * The release gate (#40, app/Data/Gate.ts): what blocks a release before
   * `latest.json` moves to it. Counts are compared with the last published
   * build, per country; the golden queries use `golden.thresholds` above.
   */
  gate: {
    /** A country losing more than this share of a count fails the gate (0.02 is 2%). */
    maxDrop: 0.02,
    /** A country gaining more than this share is reported as a warning. */
    warnRise: 0.25,
    /** A country where more than this share of the last release's street ids lead nowhere is reported as a warning (#33, #289). */
    maxIdsGone: 0.01,
    /** The counts compared. */
    metrics: ['addressPoints', 'streets', 'places', 'postcodes'] as const,
    /** Queries asked at once: about 210,000 for 38 countries, one after another until #369. */
    queries: 4,
  },

  /**
   * The public status page (#106, StatusHQ): linked from every 5xx error body
   * as `status_url`, and from the dashboard's status badge. Empty to leave it out.
   */
  statusUrl: env.MAPS_STATUS_URL ?? 'https://status.mapshq.org',

  /**
   * The domain whose StatusHQ monitors count towards `/api/status` (#232): this
   * host and everything under it. The read key sees every monitor of the team,
   * other apps' included.
   */
  statusDomain: 'mapshq.org',

  /**
   * The API edge cache (#62, ADR 0011): a Cloudflare Worker on `/v1/suggest`
   * and `/v1/search` (cloud/workers/api-edge.ts) answers repeats from the
   * edge and replays each one to the origin, which counts and bills it.
   */
  edge: {
    /**
     * How long the edge keeps an answer, in seconds: sent as
     * `CDN-Cache-Control: public, max-age=N` on answers the edge may keep.
     * 0 keeps none, and the Worker then forwards everything.
     */
    cacheSeconds: env.MAPS_EDGE_CACHE_SECONDS ?? 300,
    /**
     * The key store the Worker checks keys against (app/Edge/keyStore.ts): a
     * Workers KV namespace, by title, on the Cloudflare account that runs the
     * Worker, which binds it as `MAPSHQ_API_KEYS`. The token needs `Workers
     * KV Storage: Edit`. The account and token fall back to the tiles key
     * store's. Without them nothing is published, and the Worker forwards
     * every request.
     */
    keys: {
      namespace: env.MAPS_EDGE_KEYS_NAMESPACE || 'mapshq-api-keys',
      accountId: env.MAPS_EDGE_KEYS_ACCOUNT_ID || env.MAPS_TILE_KEYS_ACCOUNT_ID || '',
      apiToken: env.MAPS_EDGE_KEYS_API_TOKEN || env.MAPS_TILE_KEYS_API_TOKEN || '',
    },
  },

  /** Vector tiles, served by the existing R2/Worker deployment (ADR 0005). */
  tiles: {
    /** Public tile origin (`tiles.mapshq.org`). */
    baseUrl: env.MAPS_TILES_URL ?? 'https://tiles.mapshq.org',
    /**
     * The key-status store the tiles Worker checks keys against (#159,
     * app/Tiles/keyStatus.ts): a Workers KV namespace, by title, on the
     * Cloudflare account that runs the Worker, which binds it as
     * `MAPSHQ_KEYS`. The token needs `Workers KV Storage: Edit` on that
     * account. Without an account id and token nothing is published, and the
     * Worker refuses every key.
     */
    keys: {
      namespace: env.MAPS_TILE_KEYS_NAMESPACE ?? 'mapshq-tile-keys',
      accountId: env.MAPS_TILE_KEYS_ACCOUNT_ID ?? '',
      apiToken: env.MAPS_TILE_KEYS_API_TOKEN ?? '',
    },
    /**
     * Tile usage (#160, app/Tiles/usage.ts): the Analytics Engine dataset
     * the tiles Worker writes one data point per served response to (bound
     * as `MAPSHQ_TILE_USAGE`), read back with its SQL API into
     * `tile_usage_hours`. The token needs `Account Analytics: Read` on the
     * Worker's account; the account and token default to the key store's,
     * so one token with both permissions serves both. Without them nothing
     * is collected. Tiles are counted, not billed (ADR 0005).
     */
    usage: {
      dataset: env.MAPS_TILE_USAGE_DATASET ?? 'mapshq_tile_usage',
      accountId: env.MAPS_TILE_USAGE_ACCOUNT_ID || env.MAPS_TILE_KEYS_ACCOUNT_ID || '',
      apiToken: env.MAPS_TILE_USAGE_API_TOKEN || env.MAPS_TILE_KEYS_API_TOKEN || '',
      /** Hours read again on every run, for data points that arrive late. */
      lookbackHours: env.MAPS_TILE_USAGE_LOOKBACK_HOURS ?? 3,
      /** Minutes a data point may take to become queryable; the newest are left for the next run. */
      settleMinutes: env.MAPS_TILE_USAGE_SETTLE_MINUTES ?? 5,
      /** The most hours one run reads, so a collector that was down catches up over several runs. */
      maxHoursPerRun: env.MAPS_TILE_USAGE_MAX_HOURS ?? 72,
    },
    /**
     * Tilequery (#168, `GET /v1/tilequery/{lng},{lat}`, app/Tiles/TileReader.ts):
     * reads planet tiles through the tiles Worker with `key`, a publishable
     * key with the `tiles` scope that MapsHQ keeps for itself (the Worker
     * counts those tiles against it; the caller is billed the tilequery
     * request). Without a key the endpoint answers 503.
     */
    query: {
      key: env.MAPS_TILEQUERY_KEY ?? '',
      /** The zoom read; 0 for the archive's most detailed (its TileJSON `maxzoom`). */
      zoom: env.MAPS_TILEQUERY_ZOOM ?? 0,
      /** The largest `radius`, in metres, a request may ask for. */
      maxRadius: 1000,
      /** The default and largest `limit`. */
      defaultLimit: 5,
      maxLimit: 50,
      /** Decoded tiles kept in process: at most this many, and about this many bytes. */
      cache: {
        tiles: 256,
        bytes: 128 * 1024 * 1024,
      },
    },
  },

  /** Hosted and custom map styles, glyphs and sprites (#162, #163, #164, #169). */
  styles: {
    builtin: ['light', 'dark'] as const,
    hybridAvailable: false,
    /** Glyph PBF template URL served by `ServeGlyphsAction` (#163). */
    glyphsUrl: 'https://api.mapshq.org/v1/fonts/{fontstack}/{range}.pbf',
    /** Sprite base URL served by `ServeSpritesAction` (#164). */
    spriteUrl: 'https://api.mapshq.org/v1/sprites/v1/sprite',
    storageDir: 'storage/maps/styles',
    glyphsDir: 'storage/maps/assets/fonts',
    spritesDir: 'storage/maps/assets/sprites',
    spriteVersion: 'v1',
  },

  /** Static Images API (`GET /v1/static/...`, #165, app/Static/Renderer.ts). */
  static: {
    maxWidth: 1280,
    maxHeight: 1280,
    maxOverlays: 50,
    /** Images drawn at once, each in a worker; the rest wait their turn. */
    maxConcurrent: 2,
    /**
     * Requests that may wait for a turn, and for how long. One more, or longer, is answered 503.
     * With the drawing it stays under the server's limits: `server.idleTimeout` and 30 s at the proxy.
     */
    maxWaiting: 8,
    waitMs: 18_000,
    /** One drawing, counted from its turn; past it the answer is 503. */
    timeoutMs: 10_000,
    /** Finished images kept in memory (app/Static/cache.ts). */
    cache: { entries: 2000, bytes: 64 * 1024 * 1024, ttlSeconds: 86_400 },
  },

  /** Tile freshness and build-failure monitoring (#170, app/Tiles/freshness.ts). */
  tileFreshness: {
    /** Maximum acceptable age of the weekly planet build before marking degraded, in days. */
    maxAgeDays: 8,
    /** Vector layers expected in every valid basemap TileJSON. */
    expectedLayers: ['water', 'landcover', 'transportation', 'place'] as readonly string[],
    /** Sample tile coordinates checked at low and high zoom. */
    lowZoomSample: { z: 2, x: 1, y: 1 },
    highZoomSample: { z: 12, x: 1171, y: 1566 },
    /**
     * One map view of `size` x `size` tiles, asked for at once somewhere within
     * `spread` tiles of one of these cities. The fixed samples above are cached
     * at the edge, so only this one reads the archive (#238).
     */
    freshSample: {
      z: 14,
      size: 4,
      spread: 64,
      cities: [
        { lon: -97.74, lat: 30.27 },
        { lon: -104.99, lat: 39.74 },
        { lon: -84.39, lat: 33.75 },
        { lon: -96.8, lat: 32.78 },
        { lon: -112.07, lat: 33.45 },
        { lon: -86.16, lat: 39.77 },
      ],
    },
    /** Optional build-status JSON URL published by the planet build (W2). */
    buildStatusUrl: '',
  },

  /** Regional PMTiles extracts (`POST /v1/extracts`, #171, app/Tiles/extracts.ts). */
  extracts: {
    dir: 'storage/maps/extracts',
    /** Source planet archive path or URL (read-only; never written to). */
    planetSource: '',
    /** Days custom extracts remain downloadable before `PruneExtractsJob` removes them. */
    retentionDays: 7,
    /** Maximum tiles permitted in one custom extract request. */
    maxTiles: 250_000,
  },

  /** Address verification (`POST /v1/verify`, #141). */
  verify: {
    /**
     * Largest request body (#66). Every field is capped at 200 characters or
     * fewer, so a real request is under 2 KB; the router refuses more with 413.
     */
    maxBodyBytes: 16 * 1024,
  },

  /** Synchronous micro-batch endpoints (`POST /v1/geocode/bulk`, `POST /v1/verify/bulk`). */
  bulk: {
    /** Maximum items accepted in one synchronous bulk call. */
    maxItems: 50,
    /** Maximum concurrent item evaluations within a single synchronous bulk call. */
    concurrency: 8,
    /** Maximum request body size in bytes for synchronous bulk calls. */
    maxBodyBytes: 256 * 1024,
  },

  /** `Idempotency-Key` replay cache for mutating `/v1` POST routes. */
  idempotency: {
    /** How long a completed idempotent response is cached, in seconds (24 hours). */
    ttlSeconds: 24 * 60 * 60,
    /** How long an in-flight lock stays held before expiring if a process crashes. */
    inFlightSeconds: 60,
    /** Maximum accepted `Idempotency-Key` header length. */
    maxKeyLength: 255,
  },

  /** Server-minted short-lived client tokens (`POST /v1/tokens`). */
  tokens: {
    /** Token prefix for signed short-lived client tokens. */
    prefix: 'mapshq_tok_',
    /** Default token lifetime in seconds (15 minutes). */
    defaultTtlSeconds: 900,
    /** Minimum token lifetime in seconds (1 minute). */
    minTtlSeconds: 60,
    /** Maximum token lifetime in seconds (1 hour). */
    maxTtlSeconds: 3600,
  },

  /** Asynchronous batch geocoding (`POST /v1/batch`, app/Search/batch.ts). */
  batch: {
    /** Maximum rows accepted in one batch job. */
    maxRows: 100_000,
    /**
     * Largest `POST /v1/batch` body, JSON or CSV upload (#66): 100,000 rows of
     * about 160 bytes each. The router refuses a larger one with 413 before the
     * action reads it, and the WAF inspects bodies up to the same size
     * (config/security.ts), so it never refuses a body the API would accept.
     */
    maxBodyBytes: 16 * 1024 * 1024,
    /** Jobs a team may have queued or running at once; one more is refused with 429. */
    maxActivePerTeam: 3,
    /** Result lines written, and progress recorded, at a time. A resumed job repeats at most this many rows. */
    chunkSize: 50,
    /** Longest one attempt of a job may run, in seconds. */
    timeoutSeconds: 3600,
    /** Directory where batch input and NDJSON result files are stored. */
    dir: env.MAPS_BATCH_DIR ?? 'storage/maps/batches',
  },

  /**
   * 3D terrain / elevation raster-DEM source (#166, ADR 0007).
   * Uses Copernicus DEM GLO-30 encoded as Terrarium 512px lossless PNG tiles
   * served behind `tiles.mapshq.org/terrain/{z}/{x}/{y}.png`.
   */
  terrain: {
    tileUrlTemplate: 'https://tiles.mapshq.org/terrain/{z}/{x}/{y}.png',
    encoding: 'terrarium' as 'terrarium' | 'mapbox',
    tileSize: 512,
    minzoom: 0,
    maxzoom: 11,
    bounds: [-180, -85.0511, 180, 85.0511] as [number, number, number, number],
    attribution: 'Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.',
  },

  /**
   * Satellite & aerial imagery source (#167, ADR 0008).
   * Unset at launch ("bring your own imagery" for hybrid styles) until an
   * imagery licensing decision is accepted.
   */
  imagery: {
    sourceUrl: null as string | null,
    attribution: null as string | null,
  },

  /**
   * Routing engine configuration (#172–#180, ADR 0006).
   * Private zig-routing server reached strictly through MapsHQ actions.
   */
  routing: {
    /** Private base URL of the engine (never exposed publicly). */
    url: 'http://127.0.0.1:8002',
    /** Request timeout to the private routing engine in milliseconds. */
    timeoutMs: 8_000,
    /** Supported travel profiles. */
    profiles: ['driving', 'walking', 'cycling'] as const,
    /** Hard waypoint cap for Directions API (#173). */
    maxWaypoints: 25,
    /** Hard contour cap for Isochrone API (#175). */
    maxContours: 4,
    /** Cache TTL in seconds for identical isochrone requests (#175). */
    isochroneCacheSeconds: 300,
    /** Distance threshold (meters) beyond which Map Matching splits a trace into separate matchings (#176). */
    matchGapMeters: 1_500,
    /** Time gap threshold (seconds) beyond which Map Matching splits a trace into separate matchings (#176). */
    matchGapSeconds: 300,
    /** Active navigation session TTL in seconds (#180). */
    navigationSessionIdleSeconds: 1_800,
    /** ODbL attribution included in every routing response (ADR 0006). */
    attribution: 'Routing data © OpenStreetMap contributors (ODbL 1.0)',
  },

  /** Customer GeoJSON Datasets API (#181). */
  datasets: {
    /** Maximum single-feature serialized JSON size in bytes. */
    maxFeatureBytes: 262_144,
    /** Maximum vertices in a single GeoJSON feature. */
    maxFeatureVertices: 10_000,
    /** Maximum features per paginated page. */
    maxPageLimit: 500,
  },

  /** Customer hosted vector tilesets (#182). */
  tilesets: {
    /** Directory holding customer PMTiles archives (isolated from planet tiles). */
    dir: 'storage/maps/tilesets',
  },

  /** Geofencing state retention and defaults (#183). */
  geofences: {
    /** Days before inactive GeofenceState rows are purged per privacy policy. */
    stateRetentionDays: 30,
  },

  /** Customer usage, invoice and batch data exports (#185). */
  exports: {
    /** Directory storing generated export files. */
    dir: 'storage/maps/exports',
    /** Hours before signed export download URLs and files expire. */
    retentionHours: 24,
  },

  /** Regional residency & dedicated instance binding (#198, #200). */
  residency: {
    /** Region this serving process belongs to (`'global'` or `'eu'`). */
    currentRegion: 'global' as 'global' | 'eu',
    /** Optional dedicated instance publicId if this box serves a single customer (#198). */
    dedicatedInstanceId: null as string | null,
    /** EU-only public API hostname (#200). */
    euHost: 'https://eu.api.mapshq.org',
  },

  /**
   * Regional read-only replicas and their push invalidation (#99,
   * app/Support/replicaCache.ts). A replica checks keys through the framework's
   * own cache (`config.auth.apiKeys.cacheTtlSeconds`); the primary's push on a
   * revoke or rotation makes it forget them at once.
   */
  replica: {
    region: env.MAPS_REGION ?? 'us-east-1',
    role: env.MAPS_REPLICA_ROLE ?? 'primary',
    secret: env.MAPS_REPLICA_SECRET ?? '',
    urls: env.MAPS_REPLICA_URLS ?? '',
  },

  /**
   * Infrastructure alerts (#95, #96, app/Ops/alerts.ts,
   * docs/runbooks/alerts.md): CloudWatch alarms and AWS budgets arrive on the
   * `mapshq-production-alarms` SNS topic at `POST /api/ops/alarms`; failed
   * backups and restore tests are raised by the scheduler. Each is mailed to
   * `email` through CommsHQ and reported to BugHQ.
   */
  ops: {
    email: env.ALERTS_EMAIL || env.MAPS_REFRESH_REPORT_EMAIL || '',
    /** The topics `/api/ops/alarms` accepts messages from; anything else is refused. */
    alarmTopicArns: ['arn:aws:sns:us-east-1:703490717390:mapshq-production-alarms'],
  },

  /** SLA targets and credit schedule (#197). */
  sla: {
    targets: {
      standard: 99.5,
      pro: 99.9,
      business: 99.95,
      dedicated: 99.99,
    },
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

  /**
   * Customer webhooks (#86, app/Webhooks/, config/notification.ts
   * `webhooks`): how many endpoints a team may register, where the email
   * about an endpoint switched off for failing sends people, and the version
   * every event's `data.api_version` carries.
   */
  webhooks: {
    maxEndpointsPerTeam: 10,
    dashboardUrl: `${appOrigin}/dashboard/webhooks`,
    apiVersion: 'v1',
  },

  /**
   * What each team role may do (#84): the one permission matrix. Routes take
   * it as `team:<roles>` middleware through `teamCan()`
   * (app/Support/team-permissions.ts); roles are config/auth.ts `teams.roles`.
   * `members.manage` is also `auth.teams.managers`, the framework's
   * `/api/teams/{id}/people`, `/invitations` and `/members` routes.
   */
  teamPermissions: {
    'keys.view': ['owner', 'admin', 'member', 'viewer'],
    'keys.manage': ['owner', 'admin', 'member'],
    'projects.manage': ['owner', 'admin', 'member'],
    'billing.manage': ['owner', 'billing'],
    'usage.view': ['owner', 'admin', 'billing', 'member', 'viewer'],
    // Requests from the dashboard playground (#124) spend the team's allowance like any other.
    'playground.use': ['owner', 'admin', 'member'],
    'members.manage': ['owner', 'admin'],
    'audit.view': ['owner', 'admin'],
    'webhooks.manage': ['owner', 'admin', 'member'],
    // A batch's results are the customer's own addresses: the roles that could make a secret key and fetch them anyway (#143).
    'batches.download': ['owner', 'admin', 'member'],
    'terms.accept': ['owner', 'admin'],
    // Everything held for the team, members' emails and the audit log included (#112).
    'data.export': ['owner', 'admin'],
  } satisfies Record<string, readonly string[]>,
}

export type MapshqConfig = typeof mapshq

declare module '@stacksjs/types' {
  interface ConfigNamespaces {
    mapshq: MapshqConfig
  }
}

export default mapshq
