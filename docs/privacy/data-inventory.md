# Data inventory and retention

MapsHQ is a **processor** for the queries its customers' end users type, and a
**controller** for its own customers' account data. This page lists what is kept, where, why,
for how long, and who can read it. Retention values live in one place:
`config/mapshq.ts` → `privacy.retention`. Implementation: `app/Support/privacy.ts` (what may be
stored), `app/Support/retention.ts` and the prune jobs in `app/Scheduler.ts` (deleting it on time),
`app/Support/team-export.ts` (handing it over) (#112).

Hosting region: everything below is stored in AWS **us-east-1** (N. Virginia, USA). EU customers'
end-user queries are therefore processed in the United States until the EU-only endpoint
(M200) exists; the data-processing terms (M87) say so.

| Category | Where | Purpose | Retention | Who can read it |
|---|---|---|---|---|
| End-user queries | Never stored verbatim. Request logs (LogHQ, sampled, `docs/operations/logging.md`) keep `redactQuery` output only: a keyed hash, the length, the token shape. The one exception: while staff have a team on `debug-query-logging` for a support case, with the team's consent and an end date, that team's lines carry the query as typed | Abuse detection, cache tuning, repeat counting, support cases | Request logs: 30 days. Local daily log files are deleted after 30 days (`config/logging.ts` `retentionDays`). LogHQ keeps them for its project's retention: 30 days on Free; a Pro project keeps them until LogHQ can enforce a shorter one ([hqorgs/loghq#48](https://github.com/hqorgs/loghq/issues/48)), so MapsHQ's LogHQ project stays on a 30-day plan until then | MapsHQ operators |
| End-user IP addresses | Memory only (rate limiting, `CF-IPCountry` defaulting); stored truncated (`truncateIp`: IPv4 /24, IPv6 /48) | Rate limiting, abuse detection | With the request log: 30 days | MapsHQ operators |
| Looked-up IP addresses (`GET /v1/ip/{address}`, and the caller's address for `GET /v1/ip` and `proximity=ip`, #157) | Memory only, for the one lookup. The request log records the path as `/v1/ip` (`routeOf` keeps two segments) and never the answer | Answering the request | Not kept | Nobody |
| Suggest session tokens | The shared cache only (Redis): one counter per token, holding a count, never the queries. Random, client-generated, not linked to an end user | Billing a typing session as one unit | Forgotten 120 seconds after the last call (`session.idleSeconds`) | Nobody reads them individually |
| Enumeration counters | Shared cache, per key and ten-minute window: keyed hashes of a query's first three characters and of the street beside a house number, the number, a 0.05° proximity cell, counts. No query text | Scraping and enumeration detection (#67) | Expire one window after the window they count (about 20 minutes) | Nobody reads them individually |
| Abuse signals | Postgres (`abuse_signals`): key, team, window, request count, score and signal breakdown. No query text | Record of each flag, throttle and suspension (#67) | 365 days (`abuseSignalsDays`, declared on the model and deleted by the framework's daily `gdpr/prune` run) | MapsHQ operators |
| Usage counters | Postgres: `usage_daily` (per key, endpoint, day), `request_stats` (per key, endpoint, day, status and country), `tile_usage_hours`, `usage_notices`, `quota_grants`, `sla_periods` | Billing, quotas, the customer's usage page | Life of the account; erased when the team is deleted. What was billed stays on the invoices | The customer's team; MapsHQ billing |
| Service measurements | Postgres: `request_windows` (answers per five-minute window and route: counts, server errors, latency buckets), `slo_checks` (the API's readiness each window) | SLOs, burn-rate alerts and SLA credits (`docs/operations/slo.md`) | 90 days (`slo.retentionDays`), pruned daily | MapsHQ operations. No key, team, address or query: nothing in them identifies a customer |
| Customer account data (users, teams, members, projects) | Postgres | Running the account | Life of the account. Deleting a team erases its projects, members, invitations and row at once. A person's user account is erased on request with the framework's `buddy gdpr:erase`, per each model's `gdpr` declaration (self-service deletion: [stacksjs/stacks#3654](https://github.com/stacksjs/stacks/issues/3654)) | The customer's team; MapsHQ support |
| API keys | Postgres, hash only; the key is shown once at creation | Authentication | Until revoked. Deleting a team revokes every key and erases the key records at once | The customer's team sees prefixes and metadata |
| Customer content: overlay places, corrections, datasets and their features, geofences, styles, tilesets, extracts, exports | Postgres; tileset, extract and export files on the box's disk | What the customer stored to use the API | Until the customer deletes it (exports and extracts also expire on their own); erased with its files when the team is deleted | The customer's team |
| Map themes shared in the gallery (#492) | Postgres (`map_themes`: name, description, colours, the author's name; `map_theme_votes`: who voted for which theme) | The public theme gallery | Until the author deletes the theme. Erasing an account puts "Former member" in place of the author's name on its themes and deletes its votes | Everyone sees a theme and its author's name; nobody sees who voted |
| SSO connections and dedicated instances | Postgres; SSO client secrets stored, never exported | Enterprise sign-in and hosting | Until removed; erased when the team is deleted | The customer's owners and admins |
| Activity and audit log | Postgres (`activities`, `model_audits`) | Security and accountability for account changes | 365 days | The customer's owners and admins; MapsHQ support |
| Webhook endpoints and delivery attempts | Postgres (`outbound_webhook_endpoints`, `outbound_webhook_deliveries`) | Delivering, inspecting and resending a team's account events (#86); secrets stored encrypted | Attempts 30 days (`notification.webhooks.retentionDays`); endpoints until deleted | The customer's owners, admins and members |
| Connect codes (HQ connect) | Postgres (`hq_connect_codes`), hashed | One-time linking of another Stacks app | Valid for 15 minutes (`connectCodesMinutes`, passed to the HQ service); expired codes deleted daily | Nobody |
| Batch uploads and results | Object storage | Batch geocoding (M142) | 7 days after completion | The uploading team |
| Invoices and payment records | Stripe; subscription rows in Postgres | Billing, tax | As tax law requires: kept after the team is deleted and never erased by the closed-account purge | The customer's billing role; MapsHQ billing |
| Error reports | BugHQ: the error, its stack, the request id, route, team, project, key id (never the key) and plan; for a job, its name and attempts. No query text ([error reporting](../operations/error-reporting.md)) | Fixing defects | BugHQ's retention | MapsHQ engineers |
| Site analytics | AnalyticsHQ, cookie-free, honours Do Not Track: page views (none on pages whose path carries a token, nor on staff pages, `config/analytics.ts`), and product events sent by the server (`signup_completed`, `key_created`, `first_request`, `upgrade_started`, `upgrade_completed`, and `demo_query`, one per session of the home page's demo) as counts with only a key kind, plan or meter name. No query text, addresses, emails, keys or account identifiers | Product decisions: the signup-to-first-request funnel | AnalyticsHQ's retention | MapsHQ |

## Rules that tests enforce

- No persisted log line, analytics event or error report carries a field named in
  `FORBIDDEN_FIELDS` (`q`, `query`, `raw_query`, `text`, `address`, `ip`, `ip_address`,
  `remote_addr`); `forbiddenFieldsIn` finds them anywhere in a payload. LogHQ wiring (M102)
  asserts its request-log records against it.
- `redactQuery` refuses an empty key, so a deployment without `MAPS_QUERY_HASH_KEY` cannot
  silently store unkeyed, dictionary-reversible hashes.
- A product event carries only the properties `PRODUCT_EVENTS` allows it, each with one of the values
  listed there (`app/Analytics/events.ts`); anything else is dropped before it is sent.

## Data-subject requests

- **Export, for a team**: owners and admins (`data.export`) download one JSON file from the team
  settings page (`GET /api/team/export`, `app/Support/team-export.ts`). It holds every category
  above that is kept for the team: the team, members, invitations, projects with key metadata,
  usage, subscriptions, quota grants and SLA periods, webhook endpoints and deliveries, the audit
  log, the team's content, SSO connections (without secrets), abuse signals and dedicated
  instances. Key hashes and signing or client secrets are never included. Each export is recorded
  in the audit log as `team.exported`.
- **Export, for a person**: the framework's `GET /me/data-export` (Profile page) returns what the user
  models declare personal.
- **Deletion**: the team's owner deletes it from the team settings page (#125). Its keys are
  revoked (each revocation is in the audit log) and stop working within the key cache's 30
  seconds; its webhooks and batch jobs are removed; then its projects, key records, usage detail,
  content and files are erased (`app/Support/retention.ts`), and the framework removes its members,
  invitations and row. `PruneExpiredDataJob` sweeps daily for rows of teams that no longer exist
  (usage flushed seconds after a deletion), so nothing outlives `closedAccountDays` (30).
  Subscription rows stay for tax law; the audit log keeps the deletion until its own 365 days pass.

## Still to wire

- Self-service deletion of a person's user account ([stacksjs/stacks#3654](https://github.com/stacksjs/stacks/issues/3654)).
- A LogHQ retention MapsHQ can set ([hqorgs/loghq#48](https://github.com/hqorgs/loghq/issues/48)).
