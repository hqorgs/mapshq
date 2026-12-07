# Scraping and enumeration detection

Rate limits stop a key from sending too much. They do not stop a key from copying the index
slowly, a few requests a second, by walking through it. MapsHQ watches each key for the shapes
such a harvest takes through typeahead and slows it down, then suspends it, while ordinary use
on the same key is left alone (#67).

## What is watched

Every successful `/v1/suggest`, `/v1/search`, `/v1/reverse`, `/v1/retrieve` and `/v1/postcodes` request is
reduced, after the response is sent, to a few features counted per key in ten-minute windows
(`abuse.windowMinutes` in `config/mapshq.ts`):

| Signal | Counted as | A harvest looks like | Typing looks like |
|---|---|---|---|
| `distinctPrefixes` | Requests whose first three characters are new in the window | Nearly every request | Each keystroke repeats the same three characters: a few percent |
| `prefixSequence` | Requests whose first three characters come just after the key's previous ones in the alphabet | `aaa`, `aab`, `aac`, … | A few percent |
| `houseNumberWalk` | Distinct street and number pairs one or two above a number already asked on the same street | `1 rue de rivoli`, `2 rue de rivoli`, … (or every other number) | A few percent |
| `proximitySweep` | Requests whose proximity point falls in a 0.05° cell new in the window | The point moves on every request | The point stays where the user is |
| `noSession` | Suggest calls without a `session_token`, when almost nothing is retrieved | All of them | Sessions, and most end in a retrieve |

A signal needs 20 samples in the window before it counts, and a window needs
`abuse.minRequests` (100) requests before it is scored. Each signal is mapped to 0–1 and
weighted (`abuse.weights`); the score is their sum, capped at 1.

**No query text is kept.** The detector stores keyed hashes of the first three characters and of
the street text beside a number, the number itself, a coarse proximity cell, and counts. They
live in the shared cache and expire one window after the window they describe.

## What happens

`DetectEnumerationJob` runs every ten minutes and scores each active key's last completed
window (`app/Security/abuse.ts`):

| Score | Action |
|---|---|
| ≥ `abuse.thresholds.flag` (0.5) | **Flagged**: recorded, and the MapsHQ team is alerted |
| ≥ `abuse.thresholds.throttle` (0.7) | **Throttled**: also, the key is limited to `abuse.throttle.perSecond` (1) request a second for `abuse.throttle.minutes` (60). Refusals are the usual `429 rate_limited` |
| Throttled `abuse.suspendAfter` (3) windows in a row | **Suspended**: requests are refused with `403 key_suspended`, the account owners are emailed with the reason, and the team is alerted |

Every action is a row in `abuse_signals` (the `AbuseSignal` model): the key, team, window,
request count, score, each signal's value and the window's counts. One row per key and window,
so two processes scanning the same window act once.

Team alerts go to `MAPSHQ_ABUSE_EMAIL` and the configured chat channel; with neither set they are
logged as warnings.

## Review

Staff review the detector's decisions at `/admin/abuse`: the keys suspended now, each with the
window that led to it and its strongest signals in words, and every recent scored window across
accounts. Two actions, each needing a reason and filed in the account's support history:

- **Reinstate** a suspended key: the suspension and any throttle are lifted (other processes
  accept the key within the key cache's 30 seconds) and the account owners are emailed.
- **Lift a throttle** before its 60 minutes are up.

Either one starts the key's run of throttled windows afresh, so the windows that led to the review
do not count toward the next suspension. The same actions are `POST
/api/admin/abuse/keys/{key}/reinstate` and `.../unthrottle` for staff.

**Internal keys** (the `internal` scope: probes and load tests) are never watched.

## Trying it

`./buddy maps:simulate-scraper --key <key> --kind sweep|walk|proximity [--count 300]` sends
harvest-shaped traffic to an instance (`--base-url`, default the local API). Use a key made for
the drill: it will be throttled, and suspended if the drill runs for three windows. The tests
(`tests/unit/security/enumeration.test.ts`, `tests/feature/security/enumeration.test.ts`) run
the same generators against the detector, and check that a shared key's ordinary typing from
many users stays well under the flag threshold.
