# Data inventory and retention

MapsHQ is a **processor** for the queries its customers' end users type, and a
**controller** for its own customers' account data. This page lists what is kept, where, why,
for how long, and who can read it. Retention values live in one place:
`config/mapshq.ts` → `privacy.retention`. Implementation: `app/Support/privacy.ts` (#112).

Hosting region: everything below is stored in AWS **us-east-1** (N. Virginia, USA). EU customers'
end-user queries are therefore processed in the United States until the EU-only endpoint
(M200) exists; the data-processing terms (M87) say so.

| Category | Where | Purpose | Retention | Who can read it |
|---|---|---|---|---|
| End-user queries | Never stored verbatim. Request logs (LogHQ, sampled, `docs/operations/logging.md`) keep `redactQuery` output only: a keyed hash, the length, the token shape. The one exception: while staff have a team on `debug-query-logging` for a support case, with the team's consent and an end date, that team's lines carry the query as typed | Abuse detection, cache tuning, repeat counting, support cases | Request logs: 30 days | MapsHQ operators |
| End-user IP addresses | Memory only (rate limiting, `CF-IPCountry` defaulting); stored truncated (`truncateIp`: IPv4 /24, IPv6 /48) | Rate limiting, abuse detection | With the request log: 30 days | MapsHQ operators |
| Looked-up IP addresses (`GET /v1/ip/{address}`, and the caller's address for `GET /v1/ip` and `proximity=ip`, #157) | Memory only, for the one lookup. The request log records the path as `/v1/ip` (`routeOf` keeps two segments) and never the answer | Answering the request | Not kept | Nobody |
| Suggest session tokens | Memory and the usage counter; random, client-generated, not linked to an end user | Billing a typing session as one unit | 24 hours | Nobody reads them individually |
| Enumeration counters | Shared cache, per key and ten-minute window: keyed hashes of a query's first three characters and of the street beside a house number, the number, a 0.05° proximity cell, counts. No query text | Scraping and enumeration detection (#67) | Expire one window after the window they count (about 20 minutes) | Nobody reads them individually |
| Abuse signals | Postgres (`abuse_signals`): key, team, window, request count, score and signal breakdown. No query text | Record of each flag, throttle and suspension (#67) | 365 days | MapsHQ operators |
| Usage counters | Postgres (per key, endpoint, day) | Billing, quotas, the customer's usage page | Life of the account + invoice retention | The customer's team; MapsHQ billing |
| Customer account data (users, teams, projects) | Postgres | Running the account | Life of the account; deleted or anonymised 30 days after closure | The customer's team; MapsHQ support |
| API keys | Postgres, hash only; the key is shown once at creation | Authentication | Until revoked; revoked keys deleted with the account | The customer's team sees prefixes and metadata |
| Activity and audit log | Postgres (`activities`, `model_audits`) | Security and accountability for account changes | 365 days | The customer's owners and admins; MapsHQ support |
| Webhook endpoints and delivery attempts | Postgres (`outbound_webhook_endpoints`, `outbound_webhook_deliveries`) | Delivering, inspecting and resending a team's account events (#86); secrets stored encrypted | Attempts 30 days (`notification.webhooks.retentionDays`); endpoints until deleted | The customer's owners, admins and members |
| Connect codes (HQ connect) | Postgres | One-time linking of another Stacks app | 15 minutes | Nobody |
| Batch uploads and results | Object storage | Batch geocoding (M142) | 7 days after completion | The uploading team |
| Invoices and payment records | Stripe; invoice copies in Postgres | Billing, tax | As tax law requires (kept after account deletion) | The customer's billing role; MapsHQ billing |
| Error reports | BugHQ, with request data redacted to the fields above | Fixing defects | BugHQ's retention | MapsHQ engineers |
| Site analytics | AnalyticsHQ, cookie-free, no query text, no account identifiers | Product decisions | AnalyticsHQ's retention | MapsHQ |

## Rules that tests enforce

- No persisted log line, analytics event or error report carries a field named in
  `FORBIDDEN_FIELDS` (`q`, `query`, `raw_query`, `text`, `address`, `ip`, `ip_address`,
  `remote_addr`); `forbiddenFieldsIn` finds them anywhere in a payload. LogHQ wiring (M102)
  asserts its request-log records against it.
- `redactQuery` refuses an empty key, so a deployment without `MAPS_QUERY_HASH_KEY` cannot
  silently store unkeyed, dictionary-reversible hashes.

## Data-subject requests

Account export and deletion reuse the framework's GDPR support (each model declares its
`gdpr` erasure and basis; `DataExportAction` in `@stacksjs/defaults`), extended to MapsHQ's
own models. Deletion revokes keys and keeps only invoice records that tax law requires.

## Still to wire

- Scheduled pruning of each category above (a prune job in `app/Scheduler.ts`).
- Request-log redaction in the LogHQ transport (M102) and the analytics property allowlist (M103).
- Export and deletion covering `Project`, keys and usage once the ApiKey model exists (stacksjs/stacks#3555).
