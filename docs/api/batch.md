# Batch geocoding

Batch geocoding (#142, #143) runs up to 100,000 addresses as a background job. It needs a secret
key with the `batch` scope, so call it from a server.

| Request | Answer |
|---|---|
| `POST /v1/batch` | `202` with the job: `{ id, mode, status, rows, processed, result_url }` |
| `GET /v1/batch/{id}` | The job's progress |
| `GET /v1/batch/{id}/results` | The results as NDJSON, once `status` is `completed` |
| `DELETE /v1/batch/{id}` | Cancels the job and deletes it with its files |

ts-maps' `MapsHQBatchGeocoder` wraps all four. It splits larger inputs into several jobs.

## Submitting

Send JSON, `{ "rows": [...], "mode"?: "search", "countries"?: ["fr"], "language"?: "fr", "notify"?: { "email"?: false, "webhook"?: true } }`.
Each row is one of:

- an address as a string, or `{ "q": "..." }`
- structured fields: `{ "line", "city"?, "postalCode"?, "region"?, "country"? }`

You can also send `text/csv` with a header row using the same column names. Pass `mode`,
`countries`, `language`, `notify_email` and `notify_webhook` as query parameters with CSV.

### Modes

`mode` says what the job does with each row:

| `mode` | Each row | Its `result` | Key scopes |
|---|---|---|---|
| `search` (default) | Geocoded like `GET /v1/search`, free-form or structured | A `GeocodingResult`, or `null` | `batch` |
| `verify` | Checked like `POST /v1/verify`; must have `line`, `city` and `postalCode` | A `VerifiedAddress`, or `null` when nothing in the data agrees with it or two candidates do equally ([verify.md](verify.md)) | `batch` and `verify` |

A `verify` job with a row that lacks `line`, `city` or `postalCode` is refused with
`422 unprocessable` naming the row, and a key without the `verify` scope gets
`403 scope_not_allowed`; nothing is stored or counted either way. Any other `mode` is
`400 invalid_parameter`. A row's `matched` status means it geocoded (`search`) or verified
(`verify`).

Each field is at most 200 characters, the same as `q` on `/v1/suggest`. A row's `country` is an
ISO 3166-1 alpha-2 code. It limits that row only, and takes precedence over the job's `countries`.
Input that breaks these rules is refused with `422 unprocessable` before anything is stored.

## Billing and limits

- **Every row costs one `batch_rows` unit, on the `requests` meter.** The whole batch is admitted
  against the monthly allowance before the job is accepted. On Free, a batch larger than what is
  left of the month's allowance gets `429 quota_exceeded` and nothing is counted. A batch that
  exactly fits is accepted. Paid plans are never refused; rows past the allowance are overage.
- **Rows that never run are given back.** If a job fails for good, or you cancel it while it runs,
  the rows it had not processed go back to the allowance. Rows it processed stay billed, matched or
  not.
- **A team can have 3 jobs queued or running at once** (`batch.maxActivePerTeam`). Submitting
  another gets `429 rate_limited`, and nothing is counted.

## Results

The result file has one JSON line per row, in input order, in the shape `MapsHQBatchGeocoder`
reads. For a `search` job:

```json
{"row":0,"status":"matched","result":{ "...": "a ts-maps GeocodingResult" },"input":{"q":"10 Downing St, London"}}
{"row":1,"status":"unmatched","result":null,"input":{"line":"1 Nowhere Rd"}}
{"row":2,"status":"failed","result":null,"reason":"...","input":{"q":"..."}}
```

For a `verify` job, `result` is the `VerifiedAddress` `POST /v1/verify` answers:

```json
{"row":0,"status":"matched","result":{"line":"10 Downing Street","city":"London","postalCode":"SW1A 2AA","latitude":51.5034,"longitude":-0.1277,"source":"reg-gb","confidence":"rooftop","country":"GB"},"input":{"line":"10 downing st","city":"London","postalCode":"SW1A2AA"}}
```

Download them with `GET /v1/batch/{id}/results` and a secret key, or from Dashboard → Batches
(owners, admins and members: `batches.download`). Results are kept for
`privacy.retention.batchFilesDays` (7 days) and then deleted with the job.

## Being told when a job ends

When a job finishes or fails for good, MapsHQ tells you two ways (#143):

- **A webhook.** Every [webhook endpoint](webhooks.md) of the team that subscribes to
  `batch.completed` or `batch.failed` gets one signed delivery, retried until it is answered
  and logged with each attempt. The payload carries the job's `id`, `mode`, `rows`, `processed`, its
  `created_at` and `finished_at`, and for a finished job `matched`, `result_url` and
  `result_expires_at`, when the results are deleted. `POST /v1/batch` takes no callback URL; a
  `webhook_url` is refused with `400 invalid_parameter`.
- **An email** to the member who created the key that submitted the job, with a link to the
  job in the dashboard, where they download the results. A key nobody created in the dashboard (an HQ connection, for example), or whose
  creator has left the team, has the email go to the team's owners and admins. Each person can
  turn these emails off for themselves ("Batch geocoding results" in their notification settings).

Both are on unless the project's settings turn them off (Dashboard → Projects → Edit). A job can
choose for itself with `notify`: `{ "email": false }` sends no email for that job, `{ "webhook":
false }` no webhook, and both `false` sends neither. An option it leaves out follows the project.
`notify` takes only `email` and `webhook`, each `true` or `false`; anything else is refused with
`400 invalid_parameter`.

Dashboard → Batches lists the team's jobs with their progress, what each was told to send, and
every attempt to deliver its webhook.

## How it runs

The rows are written to an input file, and the job (`app/Jobs/GeocodeBatchJob.ts`) is queued.
The worker appends results 50 rows at a time (`batch.chunkSize`) and records progress after each
chunk.

- **Restarts.** A worker that dies holds its job on a 60-second lease. Another worker picks it up
  after the last complete result line, so at most one chunk is run again.
- **Retries.** A job is tried 3 times. After the last failure it is marked `failed`, its unrun rows
  are given back, and `batch.failed` is sent.
- **Cancelling.** Cancelling is recorded in the database. A worker in any process sees it at its
  next chunk and stops.

Implementation: `app/Search/batch.ts`, `app/Models/GeocodeBatch.ts`,
`app/Actions/Geocode/Batch*Action.ts`, and the admission in `app/Middleware/MeterUsage.ts`.
