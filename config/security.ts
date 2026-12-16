import type { SecurityConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'
import { dispatch } from '@stacksjs/events'
import { INTERNAL_SCOPE } from '../app/Billing/scopes'
import { ApiError, problemResponse } from '../app/Support/ApiError'
import auth from './auth'
import mapshq from './mapshq'

/** Debounce `key:rate_limited` webhooks to at most once per minute per key. */
const rateLimitWebhookLastBucket = new Map<number, number>()

function emitKeyRateLimited(request: { _apiKey?: { id: number, uuid?: string | null, name?: string, kind?: string }, _maps?: { teamId: number, projectId: number, demo?: boolean } } | undefined, limit: number, retryAfter: number): void {
  const key = request?._apiKey
  const maps = request?._maps
  if (!key || !maps || maps.demo)
    return
  const bucket = Math.floor(Date.now() / 60_000)
  if (rateLimitWebhookLastBucket.get(key.id) === bucket)
    return
  if (rateLimitWebhookLastBucket.size >= 10_000)
    rateLimitWebhookLastBucket.delete(rateLimitWebhookLastBucket.keys().next().value!)
  rateLimitWebhookLastBucket.set(key.id, bucket)
  try {
    void Promise.resolve(dispatch('key:rate_limited', {
      teamId: maps.teamId,
      project: String(maps.projectId),
      key: key.uuid ?? String(key.id),
      name: key.name ?? '',
      kind: key.kind ?? 'secret',
      limit,
      windowSeconds: 1,
      retryAfter,
      bucket,
    })).catch(() => {})
  }
  catch {
    // Never let webhook emission interfere with the 429 refusal response.
  }
}

/**
 * Key scopes only a secret key can hold (app/Support/apiKeys.ts: every scope
 * outside `PUBLISHABLE_SCOPES`). Listed here, not imported, because that
 * module reaches `@stacksjs/auth`, which reads this config;
 * tests/unit/config/openapi-security.test.ts keeps the two in step.
 */
export const SECRET_ONLY_SCOPES = ['verify', 'batch', 'datasets', 'datasets:write', 'accounts:manage', 'usage:read', 'debug'] as const

/**
 * **Services**
 *
 * This configuration defines all of your services. Because Stacks is fully-typed, you may
 * hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  api: {
    // What to do about a model whose generated store/update/destroy routes have
    // no row-level scoping - no `ownership` config, no `team_id` or `user_id`
    // column, and no explicit `ownership: false`.
    //
    // 'deny' (the default) does not register those routes; 'warn' registers
    // them and names the models at boot, which is the pre-0.75 behaviour. A
    // model restores its writes by saying who owns a row, or by declaring
    // `ownership: false` to say that nothing does. See #2375.
    rowScoping: 'deny',

    // Which models publish the REST API their `useApi` trait describes:
    // 'own' (the default) only the ones in app/Models, 'all' the framework's
    // own models as well, 'none' turns generated model APIs off, and a list
    // of model names picks exactly those (['own', 'Product'] adds one framework
    // model to yours). STACKS_MODEL_APIS overrides it. See #2866 and #2954.
    models: 'own',

    // How the OpenAPI document describes MapsHQ keys (#65). `mapsKey` and
    // `compatKey` take the key in the header; a publishable key may instead be
    // `key` in the URL (tile and embed URLs), and the Mapbox-compatible routes
    // also read `access_token`. The playground runs on the signed-in session,
    // which its `auth` middleware already documents.
    openapi: {
      info: {
        title: 'MapsHQ API',
        version: '1.0.0',
        description: 'Address autocomplete, forward & reverse geocoding, verification, batch geocoding, vector tiles, and routing across North America and Europe.',
      },
      servers: [
        { url: 'https://api.mapshq.org', description: 'Production API' },
      ],
      securitySchemes: {
        mapsHqKey: {
          type: 'apiKey',
          in: 'header',
          name: auth.apiKeys.header,
          description: `A MapsHQ key: \`${auth.apiKeys.prefixes.publishable}…\` (publishable, origin-restricted, for browsers) or \`${auth.apiKeys.prefixes.secret}…\` (secret, for servers). Each route needs a key with its scope: geocode, verify, batch, tiles or routing.`,
        },
        mapsHqKeyQuery: {
          type: 'apiKey',
          in: 'query',
          name: 'key',
          description: 'A publishable key in the URL, for tile and embed URLs. A secret key here is refused with `secret_key_in_url`.',
        },
        mapboxAccessToken: {
          type: 'apiKey',
          in: 'query',
          name: 'access_token',
          description: 'A publishable MapsHQ key where a Mapbox client sends its token (the `/compat/mapbox` routes).',
        },
      },
      middleware: {
        mapsKey: ['mapsHqKey', 'mapsHqKeyQuery'],
        // Scopes a publishable key cannot hold take a secret key, header only.
        ...Object.fromEntries(SECRET_ONLY_SCOPES.map(scope => [`mapsKey:${scope}`, 'mapsHqKey'])),
        compatKey: ['mapsHqKey', 'mapsHqKeyQuery', 'mapboxAccessToken'],
        playgroundKey: null,
      },
    },
  },

  // Application rate limits (route `.rateLimit()`, `rateLimit()`, the login
  // lockout). `scale` multiplies all of them: keep 1 in production; a test
  // suite can raise it (or set STACKS_RATE_LIMIT_SCALE) rather than turning
  // limits off.
  rateLimit: {
    scale: 1,
  },

  // Named limiters, used as `throttle:<name>`.
  rateLimiters: {
    // The dashboard playground (#124): each signed-in member's own budget
    // (the limiter runs before the playground key is chosen, so it keys by
    // the member), so trying queries never spends an integration's.
    playground: {
      limit: { max: mapshq.playground.perSecond, per: 'second' as const },
    },
    // `/v1` (#74): each API key spends its own budget (the key middleware runs
    // first and names it), sized by its team's plan (`ratePerSecond` in
    // config/saas.ts, #76), or `mapshq.abuse.throttle.perSecond` while the key
    // is throttled for enumeration (#67). A refusal is a `rate_limited`
    // problem (#63) with Retry-After and the RateLimit headers.
    v1: {
      // A throttled key gets a budget of its own: the limit is cached per
      // limiter key, so the same key would keep its plan's limit until then.
      // Keyless requests on optional-key routes (`_mapsPublic`, e.g. GET /v1/suggest)
      // get a small per-IP hourly free allowance and prompt sign-up when spent.
      // The home page's demo key (#115) is every visitor's, so each visitor
      // (by address) gets `mapshq.demo.perSecond` of it.
      key: (request: { _apiKey?: { id: number }, _maps?: { throttled?: boolean, demo?: boolean }, _mapsPublic?: { ip: string }, _mapsToken?: { subject?: string, ratePerSecond?: number }, headers?: Headers }) => {
        const ip = request._mapsPublic?.ip ?? request.headers?.get?.('cf-connecting-ip')?.trim() ?? request.headers?.get?.('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
        if (request._apiKey?.id && request._maps?.demo)
          return `demo:${request._apiKey.id}:${ip}`
        if (request._apiKey?.id && request._mapsToken && (request._mapsToken.subject || request._mapsToken.ratePerSecond))
          return `tok:${request._apiKey.id}:${request._mapsToken.subject ?? 'default'}${request._maps?.throttled ? ':throttled' : ''}`
        if (request._apiKey?.id)
          return `key:${request._apiKey.id}${request._maps?.throttled ? ':throttled' : ''}`
        if (request._mapsPublic)
          return `public:${ip}`
        return `ip:${ip}`
      },
      // Without a verified key, either the route opted into keyless public access
      // (`_mapsPublic`) or the key middleware has already refused the request.
      limit: (request: { _maps?: { key?: { scopes?: readonly string[] }, entitlements: { ratePerSecond: number, internal?: boolean }, throttled?: boolean, demo?: boolean }, _mapsPublic?: { ip: string }, _mapsToken?: { subject?: string, ratePerSecond?: number } }) => {
        if (request._mapsPublic)
          return { max: mapshq.suggest.public.perHour, per: 'hour' as const }
        // MapsHQ's own probes and load tests: never the team plan's rate (#61).
        if (request._maps && (request._maps.key?.scopes?.includes(INTERNAL_SCOPE) || request._maps.entitlements.internal))
          return { max: mapshq.internal.perSecond, per: 'second' as const }
        const plan = request._maps?.entitlements.ratePerSecond ?? 30
        const tokenCap = request._mapsToken?.ratePerSecond ?? plan
        const tighter = request._maps?.demo ? mapshq.demo.perSecond : request._maps?.throttled ? mapshq.abuse.throttle.perSecond : Math.min(tokenCap, plan)
        return { max: Math.min(tighter, plan), per: 'second' as const }
      },
      refusal: ({ retryAfter, limit }: { retryAfter: number, limit: number }, request?: { _apiKey?: { id: number, uuid?: string | null, name?: string, kind?: string }, _maps?: { teamId: number, projectId: number, demo?: boolean }, _mapsPublic?: { ip: string }, _requestId?: string }) => {
        if (request?._mapsPublic) {
          const signupUrl = mapshq.suggest.public.signupUrl
          const upgradeUrl = mapshq.quota.upgradeUrl
          const resetAt = new Date(Date.now() + Math.max(1, retryAfter) * 1000)
          return problemResponse(new ApiError(
            'rate_limited',
            `Free unauthenticated limit of ${limit} requests per hour reached. Sign up at ${signupUrl} for a free API key (10,000 sessions/month) or view plans at ${upgradeUrl}.`,
            {
              retryAfter,
              signupUrl,
              upgradeUrl,
              resetAt,
              headers: {
                'RateLimit-Limit': String(limit),
                'RateLimit-Remaining': '0',
                'RateLimit-Reset': String(Math.max(1, Math.ceil(retryAfter))),
              },
            },
          ), request._requestId)
        }
        emitKeyRateLimited(request, limit, retryAfter)
        return problemResponse(new ApiError('rate_limited', `${limit} requests per second per key`, {
          retryAfter,
          headers: {
            'RateLimit-Limit': String(limit),
            'RateLimit-Remaining': '0',
            'RateLimit-Reset': String(Math.max(1, Math.ceil(retryAfter))),
          },
        }), request?._requestId)
      },
    },
  },

  // Proxies whose forwarding headers name the client. Unset trusts loopback
  // and private networks; list your load balancer's ranges instead when other
  // hosts share that network, or [] when nothing sits in front of the app.
  // trustedProxies: ['10.0.0.0/8'],

  // The web application firewall (#66): zig-waf with the OWASP Core Rule Set.
  // On the box deploy it runs in rpx in front of every site (ts-cloud's
  // `infrastructure.compute.waf`, built from this block); docs/operations/waf.md
  // is the runbook.
  //
  // `detection` scores and logs every request and refuses none. Switching to
  // `blocking` is a deliberate edit made after reading the detection log for
  // false positives, never something a deploy does on its own.
  waf: {
    mode: 'detection',
    // Level 1 lets every golden query through with no exclusions; level 2
    // flagged 1,375 of 3,591 replayed requests (comma-separated coordinates,
    // French arrondissements), so it would need a long exclusion list first.
    // tests/feature/security/waf.test.ts replays the golden set at this level.
    paranoiaLevel: 1,
    inboundThreshold: 5,
    // The largest body any route accepts (a batch upload), so the WAF inspects
    // all of every body the API takes and never refuses one it would accept.
    // Smaller per-route caps are the routes' own `.maxBodySize()`.
    maxBodyBytes: mapshq.batch.maxBodyBytes,
    // Every method a MapsHQ route answers. Which route takes which method is
    // the router's job: a GET-only route such as /v1/suggest answers anything
    // else with 405 and an `allowed` list.
    allowedMethods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // Reviewed exclusions only, each with its reason and the narrowest path.
    // The golden replay needs none at level 1; add one only for a false
    // positive seen in the detection log.
    exclusions: [],
    // The audit log (rule ids, scores, request ids) shipped to Guardian, where
    // match counts are graphed and alerted on. Without a URL the log stays on
    // the box only.
    ...(env.MAPS_WAF_FORWARD_URL && env.MAPS_WAF_FORWARD_TOKEN
      ? { forward: { url: env.MAPS_WAF_FORWARD_URL, token: env.MAPS_WAF_FORWARD_TOKEN } }
      : {}),
  },

  firewall: {
    enabled: true,
    countryCodes: ['RU', 'IR'],
    ipAddresses: [],
    // Per-IP request ceiling. Kept low enough to blunt online brute force /
    // enumeration against auth, password-reset, and 2FA endpoints (the
    // per-account lockouts are the second line; this is the first). Raise it
    // for high-throughput public APIs — but 1000/min/IP let an attacker make
    // ~16 guesses/sec, which defeats the purpose of a firewall limit.
    rateLimitPerMinute: 100,
    useIpReputationLists: true,
    useKnownBadInputsRuleSet: true,
    queryString: [],
    httpHeaders: [],
  },
} satisfies SecurityConfig
