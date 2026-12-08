# Sessions and billing units

MapsHQ bills in two units: **sessions** for typeahead and **requests** for everything else.

## A session

A session is one person finding one address: the suggestions while they type, and the retrieve
when they pick one. Send the same `session_token` (a UUID your code generates) with each of them:

- It may hold up to **50** `suggest` calls and one `retrieve`.
- It ends at the `retrieve`. The 51st `suggest` starts a new session, and so does a call after
  **120 seconds** without one.
- A session that ends without a retrieve (the person gave up) still counts as one session.

Typing `1600 Penn`, picking a suggestion and retrieving it is one session, however many keystrokes
it took. ts-maps' `AddressAutocomplete` generates and rotates the token for you.

The response says how a call was counted, in `X-MapsHQ-Billable`: `session` (this call started a
billable session), `none` (part of a session already counted) or `request`.

## Requests

These are billed one request per call:

- `search`, `reverse`, `verify` and the other endpoints
- a `suggest` or `retrieve` without a `session_token`
- each row of a batch

Tiles, usage and attribution calls are free.

## Allowances

Each plan includes a monthly allowance of sessions and of requests. On Free, a call past the
allowance is refused with `quota_exceeded` until the month renews. Pro and Business carry on and
bill the overage per 1,000. See [rate limits and quotas](../limits.md) and the
[pricing page](https://mapshq.org/pricing).
