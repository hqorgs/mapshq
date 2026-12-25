# Error reporting

MapsHQ sends its server errors to BugHQ (`config/monitoring.ts`), from production and staging only:
local, test and CI processes never build the BugHQ reporter, so with `BUGHQ_KEY` unset nothing is
sent and nothing fails. `buddy hq:connect bughq` creates the project and writes `BUGHQ_KEY`,
`BUGHQ_READ_KEY` and `BUGHQ_PROJECT_ID`.

Every error leaves through one function, `report()` from `@stacksjs/logging`. It writes the error
log line, which LogHQ receives like any other line, and hands the error to each reporter.
`reportErrors` in `config/logging.ts` also sends `log.error(...)` lines that carry an `Error`; one
that was both reported and logged is a single event.

## What reaches BugHQ

| Failure | Reported | Context |
|---|---|---|
| A request that throws, unless the error is a 4xx | Always | The request below |
| A request MapsHQ answers `503 unavailable` itself, because search is busy or did not answer in time | Never: nothing threw. It is logged as an error line, and the availability SLO counts it ([slo.md](slo.md)) | |
| A request that answers 400 to 499 | Never: it is the caller's mistake, logged at debug | |
| A queued job whose last attempt failed | Once, after its retries are spent. Needs the Stacks release with [stacksjs/stacks#3656](https://github.com/stacksjs/stacks/issues/3656) | Job name, id, queue, attempts, the dispatching request's id, and the request fields the job carries |
| A scheduled task in `app/Scheduler.ts` that failed | Always. Needs the same Stacks release | Task name and its schedule |
| `buddy maps:test-error` | Always | `test: true` and a marker to search for |

### Request context

Once a `/v1` key is accepted (`attachMapsKey` in `app/Support/mapsKeyContext.ts`), the request
carries these fields on every log line and every error report for the rest of it. A job the request
dispatches carries them too.

| Field | What it is |
|---|---|
| `trace_id` | The request id (`X-Request-Id`), the same one the request log line has |
| `route` | `/v1/<endpoint>`, without the address id a retrieve carries |
| `team_id`, `project_id` | Whose request it was |
| `key_id` | The key's database id. Never the key, its prefix or its hash |
| `plan` | The team's plan |
| `source` | `api` or `playground` |

Each event is also tagged `team:<id>` and `plan:<plan>`, which BugHQ indexes: the admin account page
lists an account's issues of the last 30 days by that tag (#127, `customerErrors` in
`app/Admin/customers.ts`). It needs `BUGHQ_READ_KEY` and `BUGHQ_PROJECT_ID`.

### What is never sent

No report carries a field in `FORBIDDEN_FIELDS` (`app/Support/privacy.ts`): no query text, no
address, no IP. The tests check the test error and a real request's context against it. The
framework also replaces the values of secret keys (`password`, `token`, `authorization`,
`cookie`, `api_key` and others) with `[REDACTED]` before a report leaves the process.
`config/logging.ts` declares `FORBIDDEN_FIELDS` under `scrub.keys`, each matched as the whole
key, so a field that slipped into a context is redacted as well as failing the tests.

## After every deploy

```bash
./buddy maps:test-error
```

It sends one `MapsTestError` through `report()`, waits for the reporters to deliver it, prints
the marker to search for and the reporters it reached, and exits non-zero if BugHQ was not among
them. The error should be in BugHQ within a minute, tagged with the release. Locally it reaches
only the database reporter and exits 1, which is expected.

`./buddy maps:test-error --job` queues a job that fails on purpose instead. A worker runs it, so the
marker in BugHQ proves the workers report too, with the job's name, id and queue.

Then the browser side (#101): open `/admin/browser-error` as staff and press both buttons. One
throws an uncaught error, the other leaves a promise rejected. Search BugHQ for the marker the page
shows: both events should have a source-mapped stack trace and the release. The page says so when
browser reporting is off.

## Browser error reporting (#101)

**Uncaught errors and unhandled rejections** are reported by Stacks' browser reporter, configured
under `browser` in `config/monitoring.ts`. Set `BUGHQ_BROWSER_KEY`, a browser ingest key of the same
project: it is public, so it must not be `BUGHQ_KEY`. Production and staging pages then load
`/_stacks/monitoring/bughq.js` as a deferred same-origin module. URLs lose their query string, form
input is never captured, and clicks and console output are not recorded, since a suggestion's button
is an address. Unset, no page loads anything.

Both BugHQ keys below are encrypted in `.env.production`. To replace one, create another on the machine
that runs BugHQ, deploy MapsHQ with it, then end the old one:

```bash
./buddy project:token <BUGHQ_PROJECT_ID> --scope browser --name "MapsHQ pages" --out <file>
./buddy project:token <BUGHQ_PROJECT_ID> --scope browser --list
./buddy project:token <BUGHQ_PROJECT_ID> --scope browser --revoke <id>
```

`--scope upload` does the same for `BUGHQ_UPLOAD_TOKEN`.

Web UIs report caught client errors through `reportError()` (`resources/functions/reportError.ts`) to `POST /api/client-errors` (`app/Actions/ClientErrorReportAction.ts`), which forwards into `report()` server-side so no BugHQ ingest key is exposed to browsers and marketing pages pay zero third-party SDK weight.

- **Noise filtering (`app/Support/browserErrors.ts`):** drops browser-extension stack traces (`chrome-extension://`, `moz-extension://`, `safari-extension://`), `AbortError` from cancelled typeahead requests, `ResizeObserver loop`, and opaque `Script error.`.
- **Scrubbing:** strips MapsHQ API keys (`mapshq_sk_*`, `mapshq_pk_*`), `Bearer` tokens, card numbers, and sensitive query parameters (`key`, `q`, `token`, `password`) before transmission and again on the server.
- **Identity:** attaches `team_id` when signed in on the dashboard and stays anonymous on marketing and documentation pages.
- **Source maps:** `buddy deploy` uploads the ones a build makes. A page's own scripts are built when it is first rendered, so the page server keeps their maps and sends new ones to BugHQ itself (stacksjs/stx#2361). Both use `BUGHQ_UPLOAD_TOKEN`; without it, a stack trace names the built script. Production answers `404` for every `.map`. `STX_SOURCE_MAPS=0` turns it off.

## Release tagging

BugHQ tags each event with the deployed commit. `buddy deploy` writes it to the release's
`.stacks-release`, and Stacks loads it into `APP_RELEASE` at boot
([stacksjs/stacks#3657](https://github.com/stacksjs/stacks/issues/3657)), so a rollback reports
the commit it rolled back to. `config/monitoring.ts` uses it; `BUGHQ_RELEASE` overrides it and is
normally left unset. `buddy maps:test-error` warns when there is no release.

## Alert rules (in BugHQ)

Set these in the BugHQ project, mailed to the ops address:

- **New issue**: the first event of an error not seen before.
- **Regression**: an issue resolved in an earlier release that happens again.
- **Spike on `/v1`**: more than 20 events in 5 minutes with a `route` starting `/v1/`.
