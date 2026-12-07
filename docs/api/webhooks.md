# Webhooks

MapsHQ can tell your systems when something happens to your team: a key is rotated or
revoked, usage crosses a notice threshold, the monthly allowance runs out, the plan changes,
or a renewal payment fails (#86). Register an HTTPS endpoint, pick the events, and MapsHQ
posts each one to it, signed.

Owners, admins and members manage endpoints, in Dashboard → Webhooks or with `/api/webhooks`
(`webhooks.manage` in `config/mapshq.ts`). Billing members and viewers cannot. A team has at
most 10 endpoints.

## Events

| Event | Sent when | `data` |
|---|---|---|
| `apikey.rotated` | A key was rotated. The old key works until `previous_key_valid_until` | `project`, `key`, `successor`, `previous_key_valid_until` |
| `apikey.revoked` | A key was revoked. It stops working within 30 seconds | `project`, `key`, `name`, `kind` |
| `usage.threshold_reached` | A billing meter crossed a notice threshold (80% or 100% of the monthly allowance), once per threshold per month | `meter`, `period`, `threshold`, `used`, `limit` |
| `quota.exceeded` | A plan without overage (Free) used its whole monthly allowance of a meter. Requests are refused until `resets_at`; sent once per meter per month | `meter`, `period`, `used`, `limit`, `resets_at` |
| `subscription.updated` | The plan, the subscription's status or its end date changed | `plan`, `status`, `previous_plan`, `previous_status`, `ends_at` |
| `payment.failed` | A renewal payment failed. `next_attempt` is null once retries have stopped | `attempt`, `next_attempt` |
| `batch.completed` | A batch geocoding job finished. Download the results from `result_url` with a secret key before `result_expires_at` | `id`, `mode`, `status`, `rows`, `processed`, `matched`, `result_url`, `result_expires_at`, `created_at`, `finished_at` |
| `batch.failed` | A batch geocoding job stopped for good. The `refunded_rows` rows it never ran went back to the allowance | `id`, `mode`, `status`, `rows`, `processed`, `refunded_rows`, `created_at`, `finished_at` |
| `webhook.test` | You asked for a test event | `message` |

Every event's `data` also carries `api_version` (`v1`) and `team_id`. A batch job is reported
here, unless it was submitted with `notify.webhook` off or its project turns batch webhooks off
([batch geocoding](batch.md#being-told-when-a-job-ends)); `POST /v1/batch` takes no callback address. `GET /api/webhooks/events` lists the events, and the
OpenAPI document (`docs/openapi/v1.skeleton.json`, `webhooks`) has the schema of each.

## What a delivery looks like

```http
POST /your/endpoint HTTP/1.1
Content-Type: application/json
User-Agent: Stacks-Webhooks/1
X-Signature: t=1796275200,v1=5f0c…
X-Webhook-Id: msg_4b1f…
X-Webhook-Event: apikey.rotated
X-Webhook-Attempt: 1

{"id":"msg_4b1f…","type":"apikey.rotated","created":1796275200,"data":{"api_version":"v1","team_id":42,"project":"c1d2…","key":"9f0c…","successor":"77ab…","previous_key_valid_until":"2026-12-05T06:00:00.000Z"}}
```

- **Answer 2xx within 10 seconds.** Do the work afterwards. Anything else, a timeout
  included, is a failure.
- **Failures are retried** with backoff (30 s, 2 min, 8 min, … up to 12 h apart), up to 8
  attempts per event.
- **Dedupe on `X-Webhook-Id`** (the body's `id`). It stays the same across retries and
  redeliveries, and an event is never sent twice for one occurrence, but a retry can arrive
  after you have already processed an attempt whose answer was lost.
- **After 30 failures in a row** the endpoint is switched off and the team's owners and
  admins get an email. Events that happen while it is off are not sent to it. Fix the
  receiver, switch the endpoint back on, and send what it missed again from its delivery
  log.
- MapsHQ never follows redirects, and only sends to public HTTPS addresses. Private,
  loopback and link-local addresses are refused when you register, and again at every
  delivery.

## Verify the signature

`X-Signature` is `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`, keyed with the
endpoint's signing secret. While a secret is being rotated, the header carries a `v1` for
each secret, and either one matching is enough. Verify against the raw body, before
parsing it, and refuse old timestamps so a captured request cannot be replayed.

```typescript
import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyMapsHQWebhook(secret: string, header: string, rawBody: string, toleranceSeconds = 300): boolean {
  const parts = header.split(',').map(part => part.split('='))
  const t = Number(parts.find(([k]) => k === 't')?.[1])
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > toleranceSeconds)
    return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest()
  return parts
    .filter(([k]) => k === 'v1')
    .some(([, v]) => {
      const given = Buffer.from(v ?? '', 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}
```

In a Stacks app, `verifySignedWebhook(secret, header, rawBody)` from `@stacksjs/security`
does the same and throws when the signature does not match.

## Managing endpoints

All under `/api/webhooks`, signed in, for the current team. An endpoint of another team
answers 404, exactly like one that does not exist.

| Method and path | Does |
|---|---|
| `GET /api/webhooks` | The team's endpoints, oldest first |
| `POST /api/webhooks` `{ url, events }` | Register an endpoint. `events` are names from the table above, or `["*"]` for all. The response has the signing `secret`; it is not shown again |
| `GET /api/webhooks/events` | The events, with descriptions |
| `PATCH /api/webhooks/{id}` `{ url?, events?, enabled? }` | Change the URL or events, or switch the endpoint off (`false`) and on (`true`). Switching it on clears its run of failures |
| `DELETE /api/webhooks/{id}` | Delete the endpoint and its delivery log. Attempts already queued stop |
| `POST /api/webhooks/{id}/rotate-secret` `{ overlap_seconds? }` | A new signing secret. For `overlap_seconds` (default 86400, at most a week) deliveries are signed with both |
| `POST /api/webhooks/{id}/test` | Send a `webhook.test` event, whatever the endpoint subscribes to. 409 while it is switched off |
| `GET /api/webhooks/{id}/deliveries?limit=` | The delivery log, newest first: each attempt's status, HTTP status, time taken, the start of your answer, and the exact body. `limit` 1–100, default 25. Kept 30 days |
| `POST /api/webhooks/{id}/deliveries/{deliveryId}/redeliver` | Send a past delivery again: the same body and `X-Webhook-Id`, with fresh retries |

An endpoint as the API shows it:

```json
{
  "id": "0d9f6c1e-…",
  "url": "https://example.com/hooks/mapshq",
  "events": ["apikey.rotated", "quota.exceeded"],
  "status": "active",
  "failure_count": 0,
  "disabled_at": null,
  "disabled_reason": null,
  "previous_secret_valid_until": null,
  "created_at": "2026-12-04T06:00:00.000Z"
}
```

Registering, changing, rotating, deleting, and an endpoint switched off for failing all
appear in the [audit log](audit-log.md) as `webhook.*` entries.

Tested in `tests/feature/accounts/webhooks.test.ts`.
