# Web application firewall

MapsHQ runs zig-waf with the OWASP Core Rule Set (CRS) in front of every site (#66). The settings
are `waf` in `config/security.ts`. On the box deploy, Stacks hands them to ts-cloud as
`infrastructure.compute.waf`, and rpx runs the engine before a request reaches the app. Anything
`config/cloud.ts` sets under `compute.waf` overrides those settings field by field, and the deploy
says when it does.

## Settings

| Setting | Value | Why |
|---|---|---|
| `mode` | `detection` | Scores and logs every request, refuses none. See [Switching to blocking](#switching-to-blocking). |
| `paranoiaLevel` | 1 | The golden replay passes with no exclusions. Level 2 flagged 1,375 of 3,591 replayed requests (comma-separated coordinates, French arrondissements). |
| `inboundThreshold` | 5 | The CRS default: one critical match is enough. |
| `maxBodyBytes` | `mapshq.batch.maxBodyBytes` (16 MiB) | The largest body any route takes, so the WAF inspects all of every accepted body and never refuses one the API would accept. |
| `allowedMethods` | GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE | Every method a route answers. TRACE, CONNECT and anything else are refused. |
| `exclusions` | none | Add one only for a false positive seen in the detection log. |
| `forward` | set when `MAPS_WAF_FORWARD_URL` and `MAPS_WAF_FORWARD_TOKEN` are | Ships the audit log to Guardian. |

## Limits the app enforces

These are the API's own limits, answered by the router and the actions rather than by CRS rules:

| Limit | Where | Answer |
|---|---|---|
| Methods per route | the router: a route answers only the methods it is registered for | 405, with an `allowed` list. `GET /v1/suggest`, `/v1/search`, `/v1/reverse` and `/v1/retrieve/{id}` take GET and HEAD; `/v1/verify` takes POST. CORS preflights are answered by the `cors` middleware. |
| `POST /v1/verify` body | `.maxBodySize(mapshq.verify.maxBodyBytes)`, 16 KiB | 413 before the action runs. A real request is under 2 KB: every field is 200 characters or fewer. |
| `POST /v1/batch` body | `.maxBodySize(mapshq.batch.maxBodyBytes)`, 16 MiB | 413. 100,000 rows of a full US address are about 9 MB of JSON. |
| `q` | `mapshq.suggest.maxLength`, 200 characters | 400 `invalid_parameter` naming `q`, in the problem format. |

Two gaps, both filed upstream:

- The router's 405s and 413s use the framework's JSON shape, not the `/v1` problem format
  (stacksjs/stacks#3650).
- Header-count, header-size and request-target caps can't be set yet: `@stacksjs/waf` enforces them
  in process, but neither `security.waf` nor ts-cloud's `compute.waf` declares them
  (stacksjs/stacks#3651, stacksjs/ts-cloud#274).

## The golden replay

`tests/feature/security/waf.test.ts` sends every golden query through the real engine with these
settings, forced to blocking:

- `/v1/suggest` and `/v1/search`, each with five parameter shapes: bare, `proximity`, `bbox`,
  `countries` with `language`, `types` and `limit`, and `session_token`.
- A verify body for each query, plus one batch of all of them.
- Retrieve, reverse, a CORS preflight and a batch cancel.

The queries are the golden sets plus addresses with apostrophes, slashes, `#`, `&`, quotes,
non-Latin scripts, and street names that are SQL keywords. It expects none of them to match. It also
checks that real attacks (SQL injection, XSS, path traversal, command injection) and a TRACE request
are still refused.

The replay needs the engine and the rules, so CI skips it unless both are present:

```bash
ZIG_WAF_LIBRARY=/path/to/zig-waf/zig-out/lib/libzig-waf.dylib ZIG_WAF_CRS=/path/to/coreruleset DB_DATABASE_PATH=database/agent-settings.sqlite bun test --isolate ./tests/feature/security/waf.test.ts
```

`ZIG_WAF_LIBRARY` is `zig-out/lib/` after `zig build` in a zig-waf checkout. `ZIG_WAF_CRS` is a
`coreruleset/coreruleset` checkout at the tag zig-waf pins (v4.28.0). Run it after any change to
these settings, a CRS upgrade, or a new golden set.

One finding the replay records and leaves alone: an apostrophe followed by an SQL comment (for
example `Rue de l'Union -- Lot 4`) is scored as injection. That is the SQL injection rule doing its
job, so there is no exclusion for it.

## Reading the detection log

On the box, every match goes to `/var/log/ts-cloud/waf-audit.log`. Each record carries the rule
ids that matched, the anomaly score, the method, the URI and the client address. With forwarding
on, Guardian receives the same records as OCSF events, one per line. That is where match counts are
graphed, and where an alert fires on a rise in matches or in blocks.

For each match, decide whether it is an attack or a real customer request:

- **Attack:** nothing to do. In blocking mode it will be refused.
- **Real request:** add an exclusion for the narrowest rule and path. Give its reason, and add the
  request to the golden replay so it stays covered:

```ts
exclusions: [
  { ruleId: 942100, pathPattern: '^/v1/(suggest|search)', reason: 'Street names with an apostrophe and a hyphen look like SQL to libinjection' },
],
```

## Switching to blocking

The switch is a deliberate edit to `mode`, made once all of these hold:

1. At least two weeks of production detection log are reviewed, and every real request it matched
   is excluded, or is now covered by the golden replay.
2. The golden replay passes with the engine and CRS version the box runs.
3. MapsHQ runs a Stacks that carries `allowedMethods` to the box (3cc6d67d50) on a ts-cloud that
   renders it (eca30080). Before that, the box allows only CRS's default GET, HEAD, POST and OPTIONS,
   and blocking would refuse `DELETE /v1/batch/{id}` and the dashboard's PUT, PATCH and DELETE
   routes.
4. Forwarding is on, so blocks are counted and alerted on from the first minute.

Once blocking is on, a blocked request gets the status rpx is configured with (403). Until
stacksjs/ts-cloud#274 lands, that response is not in the problem format and has no request id.
Support finds a blocked request in the audit log by time, client address and URI.

To undo, set `mode` back to `detection` and deploy.
