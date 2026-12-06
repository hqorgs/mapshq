# Batch geocoding

Batch geocoding (#142, #143) runs up to 100,000 addresses as a background job. It needs a secret
key with the `batch` scope, so call it from a server.

| Request | Answer |
|---|---|
| `POST /v1/batch` | `202` with the job: `{ id, status, rows, processed, result_url }` |
| `GET /v1/batch/{id}` | The job's progress |
| `GET /v1/batch/{id}/results` | The results as NDJSON, once `status` is `completed` |
| `DELETE /v1/batch/{id}` | Cancels the job and deletes it with its files |

ts-maps' `MapsHQBatchGeocoder` wraps all four. It splits larger inputs into several jobs.

## Submitting

Send JSON, `{ "rows": [...], "countries"?: ["fr"], "language"?: "fr" }`. Each row is one of:

- an address as a string, or `{ "q": "..." }`
- structured fields: `{ "line", "city"?, "postalCode"?, "region"?, "country"? }`

You can also send `text/csv` with a header row using the same column names. Pass `countries` and
`language` as query parameters with CSV.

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
reads:

```json
{"row":0,"status":"matched","result":{ "...": "a ts-maps GeocodingResult" },"input":{"q":"10 Downing St, London"}}
{"row":1,"status":"unmatched","result":null,"input":{"line":"1 Nowhere Rd"}}
{"row":2,"status":"failed","result":null,"reason":"...","input":{"q":"..."}}
```

Results are kept for `privacy.retention.batchFilesDays` (7 days) and then deleted with the job.

## Being told when a job ends

`POST /v1/batch` takes no callback URL; a `webhook_url` is refused with `400 invalid_parameter`.
To be notified, register a [webhook endpoint](webhooks.md) for `batch.completed` and `batch.failed`.
Deliveries are signed, retried and logged, and the address is checked on every attempt.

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
