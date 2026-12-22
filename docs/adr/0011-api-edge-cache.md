# ADR 0011: Edge caching of suggest and search

- Status: **accepted** 2026-12-08
- Issue: #62 (depends on #93 for the origin check, and on the Stacks cache and purge helpers S22 and S23)
- Code: `cloud/workers/api-edge.ts` (the Worker), `app/Edge/request.ts` (rules shared with the
  Worker), `app/Edge/keyStore.ts` (the key store), `app/Edge/origin.ts` (the origin's half)

## Context

Typeahead repeats itself. Across all callers, the same short prefixes ("main", "10 down",
"rue de") come in all day, and the in-process result cache (#60) already answers most of them
without the engine. But every answer still takes a round trip to one box in us-east-1: about
90 ms of network for a caller in Europe (#99) before any work is done.

Cloudflare's edge sits in front of the API (#93), in the caller's own data centre. If it could
keep answers, a repeat would be served in a few milliseconds. The difficulty is that `/v1` is not
a public page:

- **Every request needs a key**, checked against its origin allowlist, IP allowlist, scopes,
  suspension and expiry. A cached answer must not reach a caller the origin would refuse.
- **Every request is billed** (ADR 0005): per request, or per session for suggest with a
  `session_token`. A cached answer must still be counted, and against the right session.
- **Rate limits, quotas and spend caps** apply per key and team, and depend on counters only the
  origin holds.
- **Some answers are not shared**: debug answers, a project's private overlay places (#153),
  permanent geocoding (#144), `proximity=ip`, and points of interest by plan (#145).

A plain Cloudflare cache rule on `/v1/suggest` would skip all of these on a hit. A cache keyed
on the key itself would skip none of the checks, but would split the cache by key and still miss
billing.

## Decision

A Cloudflare Worker on `api.mapshq.org/v1/suggest*` and `api.mapshq.org/v1/search*` answers
repeats from the edge cache. Everything about keys, limits and billing stays with the origin,
which sees every request, either as the original (miss) or as a replay (hit).

### What the edge may answer

`planEdgeRequest` (app/Edge/request.ts) decides from the URL alone. A `GET` of suggest or search
is cacheable unless it has `debug`, `permanent`, `proximity=ip`, a repeated parameter, an empty
`q`, a `q` over 200 characters, or a point that is not a plain decimal. Those go to the origin
untouched, so the origin answers or refuses them exactly as before.

The key store (below) lists a key only when the edge can make every check the origin makes up
front, and the shared answer is the whole answer for it. At request time the Worker then
requires:

- the key is listed and not past its expiry;
- a publishable key comes from one of its allowed origins (`Origin`, else `Referer`, matched as
  `originAllowed` matches them);
- a secret key does not come from a browser (`Origin` or `Sec-Fetch-Mode`);
- a request for points of interest (`types=poi`, `categories`) comes from a plan that has them;
- the key store names a live release.

If any of these fails, the request goes to the origin untouched.

### The cache key

The Worker forwards a canonical request: parameters sorted, `q` normalized as the result cache
normalizes it (the shared `app/Search/queryKey.ts`), the proximity point rounded to 0.001°
(about 110 m), and the key moved from the URL to the header. Rounding is finer than the origin's
own (0.01°, or 0.001° for points of interest), and the origin receives the rounded point, so all
requests that share an entry were answered for exactly the same input.

The entry is keyed by:

- the canonical query, without `key` or `session_token`;
- the release the key store names;
- the caller's country (`CF-IPCountry`), which can be a soft ranking bias;
- whether the plan includes points of interest, which changes the default result types.

The key itself is not part of it, so every customer's repeats share entries.

### Which answers are kept

The origin decides. `SuggestAction` and `SearchAction` add `CDN-Cache-Control: public,
max-age=N` and `Cache-Tag: mapshq-release-<id>` to an answer only when it is the shared answer:
not degraded, not debug, with no overlay places merged in, not permanent, and not biased by the
caller's own address (`proximity=ip`, or the country looked up from the address when
`CF-IPCountry` is missing). `Cache-Control` stays `private, max-age=60`, so no other shared cache
keeps it. N is `config.mapshq.edge.cacheSeconds` (300 by default; 0 turns marking off).

The Worker stores a 200 only when it carries that header, sets no cookie, and came from the
release the key store names. It keeps the body and a short list of headers (content type,
release, storage, region, CORS, cache tag). It never keeps the per-request ones: `X-HQ-Usage`,
`X-MapsHQ-Billable`, `X-MapsHQ-Session`, `Server-Timing`, `Set-Cookie`.

### Billing and limits: the replay

On a hit, the Worker answers at once with the stored body (`X-MapsHQ-Cache: edge`). It then
replays the canonical request to the origin with `ctx.waitUntil`, adding `X-MapsHQ-Edge: replay`
and the result count, with the caller's own headers (key, `Origin`, `CF-IPCountry`) and the same
`X-Request-Id` it gave the caller.

At the origin, the replay runs through the full middleware chain: the key (with its IP and
origin checks), region and spend cap, the rate limit, quota admission and metering, and
enumeration watching. The action then skips the search. Suggest records the session unit from
the `session_token`, exactly as a miss would. Both answer `204 No Content`, which the meter bills
as a served answer.

If the origin refuses the replay (401, 402, 403, 429), the Worker stops answering for that key in
its isolate until the refusal's `Retry-After` (a minute without one). After a 401 it looks the
key up again once that time is up. From then on the caller gets the origin's own refusal. A replay
that cannot reach the origin is dropped. The caller already has the answer, and the next replay
tries again.

The replay header carries no secret. A replay returns no results, so a client that sends one
itself only pays for a request it gets nothing from.

### The key store

`app/Edge/keyStore.ts` publishes into a Workers KV namespace (`mapshq-api-keys`, bound as
`MAPSHQ_API_KEYS`) one entry per key the edge may answer for, keyed by the SHA-256 of the key:
`{ kind, origins, poi, expires? }`. It also publishes a `release` entry holding the live release
from the pointer. It uses the same diff-and-fingerprint sync as the tiles key store (#159), now
shared in `app/Support/kvSync.ts`.

A key is listed when it:

- has the `geocode` or `*` scope;
- is not revoked, suspended or expired, and belongs to a project whose team exists and is not
  suspended;
- has no IP allowlist;
- if publishable, has at least one allowed origin;
- belongs to a project that is not pinned to the EU or to a dedicated instance, and has no
  overlay places.

It is published every five minutes, and soon after any of these:

- a key event or a plan change (`app/Listeners/Edge/PublishEdgeKeys.ts`);
- a suspension, or an abuse suspension or reinstatement;
- a project's first overlay place being added, or its last being removed;
- a release switch.

The Worker remembers each status and the release for a minute per isolate, and reads KV with a
one-minute cache.

### Release switches

The Worker keys every entry by the release the store names. When a release is activated,
`app/Listeners/Edge/RefreshEdgeCache.ts` publishes the store with the new release and purges the
previous release's tag with `purgeCdn` (Stacks S23). Correctness does not depend on the purge:
entries under the old release are simply never looked up again. While the store still names the
old release (KV propagation plus the Worker's minute), the Worker refuses to store answers stamped
with the new one, so no old-release key ever holds a new answer or the reverse.

## Consequences

- **What leaks, and for how long.** A cached answer can reach a caller the origin would now
  refuse in two ways, and both are bounded:
  - **A key change.** A key that is revoked, suspended, re-scoped, IP-restricted or moved to an
    overlay project is served from the cache until the store is published (seconds, from the
    queued job) and the change propagates: KV's minute plus the Worker's minute.
  - **A limit.** A key over its rate limit, quota or spend cap is served one answer per isolate
    before the refused replay stops it, until `Retry-After`.

  Both serve only data any key could fetch, never another customer's. Neither is ever unbilled:
  the replay counts every answer the origin accepts.
- **Response headers differ on a hit.** An edge answer carries `X-MapsHQ-Cache: edge` and a
  request id, but no `X-HQ-Usage`, `X-MapsHQ-Billable`, `X-MapsHQ-Session` or `Server-Timing`.
  Those are known only once the replay is billed. The API reference says so.
- **Every hit still costs the origin a request**, but not the search: the key check, counters
  and a 204. What is saved is the caller's round trip, and the engine and Tier 2 work.
- **No `ETag` and no `Vary`.** The Worker looks entries up by a key it builds from the normalized
  request and the release, so a `Vary` would change nothing at the edge, and browsers are told the
  answer is private. An `ETag` would invite `If-None-Match`, and a 304 is not a 2xx: it would not be
  billed although the search ran to produce it.
- **The country splits the cache** into about 40 parts. Cloudflare's caches are per data centre,
  and a data centre mostly serves a few countries, so the cost is small.
- **Changes the scheduled run alone picks up:** an expired key (KV drops it at its expiry anyway)
  and a project being pinned to the EU or a dedicated instance (an admin change that dispatches
  no event).

## What infrastructure must add

These belong to the deployment configuration (`config/cloud.ts`, owned by infra) and are listed
on #62 and #93:

1. Declare the Worker, with a route on each path rather than a custom domain, since the API
   hostname keeps its origin:

   ```ts
   workers: {
     apiEdge: {
       name: 'mapshq-api-edge',
       entry: 'cloud/workers/api-edge.ts',
       bindings: { kvNamespaces: { MAPSHQ_API_KEYS: 'mapshq-api-keys' } },
       routes: ['api.mapshq.org/v1/suggest*', 'api.mapshq.org/v1/search*'],
     },
   },
   ```

   Worker routes need ts-cloud support (stacksjs/ts-cloud, `WorkerConfig.routes`).
2. Set `MAPS_EDGE_KEYS_ACCOUNT_ID` and `MAPS_EDGE_KEYS_API_TOKEN` (or rely on the tiles key
   store's) for the account holding the mapshq.org zone, with `Workers KV Storage: Edit`. The
   purge needs `Zone > Cache Purge` on the deploy's Cloudflare token.
3. Keep the `/v1` cache bypass: the Worker uses the Cache API, not cache rules. Transform rules
   (the `X-Origin-Verify` header) apply to the Worker's own requests to its zone, so it needs no
   copy of the origin secret.
