# Logging

MapsHQ ships its logs to LogHQ on one channel, `mapshq` (`config/logging.ts`), from production and
staging only: local, test and CI processes never construct the transport. `buddy hq:connect loghq`
writes `LOGHQ_KEY`, `LOGHQ_READ_KEY` and `LOGHQ_PROJECT_ID`; without `LOGHQ_KEY` nothing is sent.

## Request logs (#102)

One structured line per logged `/v1` answer (`app/Support/requestLog.ts`), written once the answer
has been sent, so a request never waits for its line.

Which answers are logged (`config/mapshq.ts` → `logging`):

| Answer | Logged | Level |
|---|---|---|
| 500 and up | Always | `error` |
| 400 to 499, except 429 | Always | `warning` |
| Slower than `slowMs` (default 60 ms, the suggest p95 budget) | Always | `warning` |
| Anything else, the limiter's 429s included | One in `1 / sampleRate` (default 1 in 100) | `info` |
| Any answer of a team on `debug-query-logging` | Always, with the query as typed | as above, `info` for a success |

Each process sends at most `maxPerMinute` lines a minute (default 6000). Past that, lines are dropped
and counted, and once the minute is over one `warning` line says how many were dropped.

The message reads on its own and names the account, so a search by request id shows whose request it
was: `GET /v1/suggest 200 in 14.2 ms (team 12, key 34)`. The admin customer search (#127,
`/admin/customers`) reads it the same way: a request id a customer quotes finds their account when its answer was
logged, which every error's is (it needs `LOGHQ_READ_KEY` and `LOGHQ_PROJECT_ID`).

### Fields

| Field | Meaning |
|---|---|
| `request_id` | The router's id: the client's `X-Request-Id` when well-formed, else its own; also LogHQ's own request id, so `request:<id>` finds the line |
| `method`, `path` | `GET`, `/v1/suggest`. The path stops after the endpoint: a retrieve's address id is never logged |
| `endpoint` | The endpoint meter the route counts against (`geocode_requests`, `verify_requests`...) |
| `status`, `duration_ms` | The answer's status and the time to answer, in milliseconds |
| `team_id`, `project_id`, `key_id` | Whose request it was: the key by its id, never the key itself |
| `source` | `api`, or `playground` for the dashboard playground |
| `country` | Cloudflare's `CF-IPCountry` for the caller, two letters, or null |
| `results` | How many results the answer held (suggest, search, reverse, retrieve), else null |
| `error_code` | On a refusal, its code from the errors page (`unavailable`, `invalid_parameter`...) |
| `error_detail`, `error_cause` | Only on 500 and up. The sentence the caller got, and what was behind it: which wait ran out for a search that timed out (no slot free, or no answer), else the error's name |
| `reason`, `sample_rate` | Why the line exists (`error`, `slow`, `sampled`, `debug`) and the share of such answers logged: weight a `sampled` line by `1 / sample_rate` to estimate totals |
| `query_hash` | `redactQuery`'s keyed hash of the folded query (#112): the same query in any case or spacing has the same hash, and without the deployment's key it cannot be reversed by trying addresses |
| `query_length`, `query_shape` | The query's length in characters and one class per token: `n` digits, `a` letters, `m` mixed, `p` punctuation. `1600 Pennsylvania Avenue` is `naa` |
| `debug_query` | The query as typed. Only on lines of a team on `debug-query-logging` |

No line carries the query text otherwise, an IP address, a key or a field
`forbiddenFieldsIn` names (`app/Support/privacy.ts`); `tests/feature/request-log.test.ts` checks it.
There is no result cache yet (#60), so lines carry no cache field.

### Debug logging for one team

For a support case the team asked for help with, staff turn on `debug-query-logging` for that team
at `/admin/flags`, with the team's consent as the reason and an end date. Every answer of the team is
then logged with `debug_query`. A process reads the flag at most every 30 seconds, so the change and
the end date take effect within half a minute. The flag cannot be rolled out to a share of teams.

### Retention and volume

LogHQ keeps request lines for 30 days, as `privacy.retention.requestLogsDays` and the data inventory
(`docs/privacy/data-inventory.md`) state. The limit comes from the project's LogHQ plan: Free keeps 30
days, and LogHQ deletes older lines itself. Moving the project to a plan that keeps lines longer would
break the promise until LogHQ lets a project choose fewer days
([hqorgs/loghq#48](https://github.com/hqorgs/loghq/issues/48)). At the default
1 in 100 sample, a million suggest requests a day are about 10,000 lines plus every error and slow
answer; raise `MAPS_LOG_SAMPLE_RATE` only for an investigation.

### Cost

With every answer logged and LogHQ's transport attached, an answer waits about 0.002 ms at p95 for the
log. The line is written after the answer has gone and takes about 0.3 ms at p95. Measured on an Apple
Silicon Mac on 2026-12-24; `tests/feature/search/request-log-overhead.test.ts` prints both numbers and
fails when an answer waits 1 ms or more.

### Querying

- `channel:mapshq path:/v1/suggest` for suggest lines; `reason:error` for faults; `status:>=500`.
- `request:<id>` for one request, the id a customer quotes from an error body.
- `query_hash:<hash>` for repeats of one query, without anyone reading it.

## Other lines

Index build jobs log each step's counts at `info` (`[job] StageSourceJob FR: ...`), as do the
scheduled jobs. Personal data stays out of every line: the welcome email job logs that it sent, not to
whom.

The long tasks end their line with how long they took, so an incident log shows where the time went:

- Each index build step: `[job] BuildPostcodesJob DE: ... in 41.2 s`.
- A release swap, split into its steps: `[publish] release 2026-12-01 is live in 312.4 s (imported
  288.0 s, canary 9.1 s, switch 15.3 s; 41200311 documents); 2026-11-01 kept for rollback`.
- The backups and the restore test: `[scheduler] Daily database backup finished in 83.4 s`. A failed
  one raises the backup alert instead (`docs/runbooks/restore.md`).

The result cache for `/v1/suggest` and `/v1/search` (#60) writes one `info` line per process every
`suggest.resultCache.logIntervalSeconds` (default 5 minutes), and only when it answered something in
that time: `[search] result cache: 812 hits, 204 misses (79.9%) since last report; 9120 entries,
14250 KiB, 0 evicted in total`. No query text is in it.
