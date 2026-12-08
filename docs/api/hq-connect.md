# Connecting a Stacks app (`buddy hq:connect mapshq`)

MapsHQ is an HQ service, like BugHQ or LogHQ (#109, #110). Any Stacks app gets a MapsHQ
project and its keys with one command, and no copying keys out of the dashboard:

```sh
buddy hq:connect mapshq
```

The command prints a confirmation code and opens `https://mapshq.org/cli/connect` in a
browser. Sign in (or create an account), pick the team, type the code the terminal shows and
approve. The terminal then writes these to the app's `.env`:

| Variable | What it is |
|---|---|
| `MAPSHQ_URL` | `https://mapshq.org` |
| `MAPSHQ_KEY` | A secret key (`mapshq_sk_…`) with the `geocode`, `verify`, `batch` and `tiles` scopes. Send it as `X-MapsHQ-Key` from the server only |
| `MAPSHQ_READ_KEY` | A secret key with only `usage:read`, for `GET /api/v1/usage` |
| `MAPSHQ_PROJECT_ID` | The project's id |

## What approving does

- **The project.** Approving creates a project named after the app in the chosen team. If
  the team already has a project of that name, approving reuses it and adds two new keys.
  An archived project is not reused: restore it in the dashboard, or connect under
  another name.
- **The keys.** Both are ordinary project keys: they appear in the dashboard and in the
  team's [audit log](./audit-log.md) as `api_key.created` with `via: hq_connect`. Rotate or
  revoke them there. Approving is refused when the project has no room for two more keys
  (`keys.maxPerProject`).
- **Usage.** What the app does counts toward the team's plan, like any other key.

## Who can approve

Owners, admins and members of the team. A role needs both `projects.manage` and
`keys.manage` (`teamPermissions` in `config/mapshq.ts`), so billing members and viewers
cannot. The team must have accepted the current terms of service, and the person approving
must have verified their email address: connecting issues keys, which wait for a verified
address as they do in the dashboard (#71). Until then the page asks them to open the link
from their sign-up email and reload.

## How the approval is protected

- The link alone approves nothing. The person approving must also type the confirmation
  code the terminal printed, and the page never shows it, so a link someone was sent cannot
  be agreed to by itself.
- A request lasts ten minutes, can be approved once, and its keys are handed to the
  terminal once. Only a hash of the code is stored.
- Approving needs a signed-in session and the CSRF token, and is limited to ten tries a
  minute per person.

## Endpoints

| Endpoint | Called by | Limit |
|---|---|---|
| `POST /api/cli/connect` `{ app }` | The CLI: answers `{ code, approveUrl, confirmCode }` | 10 a minute per address |
| `GET /api/cli/connect/{code}` | The CLI, about once a second: `pending`, `approved` with the keys (once), or `expired` | 120 a minute |
| `GET /api/cli/connect/{code}/describe` | The approve page, signed in: the app asking and the teams it can join | 30 a minute |
| `POST /api/cli/connect/{code}/approve` `{ confirm, team }` | The approve page, signed in | 10 a minute |
| `GET /api/v1/usage` | The connected app, with `Authorization: Bearer $MAPSHQ_READ_KEY` | 60 a minute |

`/api/v1/usage` answers the team's meters for this month, the same numbers as
[`GET /v1/usage`](./usage-metering.md):

```json
[
  { "meter": "sessions", "used": 1250, "limit": 10000, "period": "2026-12", "state": "ok", "upgradeUrl": "https://mapshq.org/pricing" },
  { "meter": "requests", "used": 310, "limit": 10000, "period": "2026-12", "state": "ok", "upgradeUrl": "https://mapshq.org/pricing" }
]
```

The approve route answers 403 when the member may not connect apps, the terms are not
accepted or their email address is not verified (`reason: email_not_verified`), 404 for a team they are not in, 409 for an archived project, a full project or a
request already approved, 410 once it has expired, and 422 for a wrong confirmation code.
