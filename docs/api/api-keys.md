# API keys

Every request to `/v1` carries a project's key in the `X-MapsHQ-Key` header (#70). A key belongs to
one project, and a project to one team. There are two kinds:

- **Publishable** (`mapshq_pk_…`): for browsers and apps. Scopes `geocode` and `tiles` only, and
  only from the origins listed on the key. `https://*.example.com` allows every subdomain of
  example.com; a bare `*` or a whole top-level domain is refused. A publishable key needs at least
  one origin, because anyone who opens your site can read it. Tiles on `tiles.mapshq.org` take
  only publishable keys with the `tiles` scope (`tiles.md`).
  A native app has no web origin, so it sends one the key allows in an `Origin` header, as
  `examples/native/address-form` does. For a key that expires, have your server mint a client token
  (`POST /v1/tokens`) and send that instead.
- **Secret** (`mapshq_sk_…`): for servers. Any scope (`geocode`, `verify`, `batch`, `tiles`,
  `usage:read`, `debug`), optionally limited to IPv4 or IPv6 addresses and CIDR ranges. `debug`
  lets `debug=1` on `/v1/suggest` and `/v1/search` return the ranking breakdown (`search.md`); it
  is never on a key unless you add it.

MapsHQ stores a SHA-256 of each key and a hint (`mapshq_sk_AbCd…wxYz`). The full key is in the
response that creates or rotates it and nowhere else: not in the key list, not in the database, and
not in the dashboard after its dialog is closed.

## The keys page (#122)

`/dashboard/keys` (`resources/views/dashboard/keys.stx`) is the interface to the endpoints below.

- **Projects.** Pick the project whose keys to show; `?project=<uuid>` keeps the choice on reload.
  A team with no project yet creates its first one from the empty state.
- **The list.** Each key's name, type, hint, scopes, origins or IP ranges, created and last used
  dates and status: active, valid until a date (a rotated key, or one created with an expiry),
  expired or revoked, and a sparkline of its requests per day over the last 14 days with their
  total. Revoked and expired keys are hidden until asked for. The page shows how many
  of the project's `keys.maxPerProject` (50) active keys are in use.
- **Create.** Name, type, scopes, origins (publishable) or IP ranges (secret), and an optional
  expiry date. The form warns, and will not submit, while a publishable key has no origin.
- **The new key.** Shown in the key field (`<SecretField>` from `@stacksjs/components`) with show
  and copy buttons, once. Closing the dialog drops it from the page's memory.
- **Edit.** Rename a key or change its scopes and restrictions; the key itself does not change.
- **Rotate.** Issues a new key with the same rules, shown once. The old key keeps working for the
  overlap chosen in the dialog, one of `keys.rotationOverlapChoices` (none, an hour, a day or a
  week; `keys.rotationOverlapSeconds`, 24 hours, is preselected), then stops on its own. None stops
  it at once, for a key that leaked.
- **Revoke.** After a confirmation stating the effect. Requests with the key are refused at once by
  the process that revoked it and within `auth.apiKeys.cacheTtlSeconds` (30 seconds) by every
  other one; the page states that figure.
- **Snippets.** Selecting a key shows copy-ready code for it: `ts-maps` for a publishable key, `curl`
  for a secret one. The code names the key by label and hint and reads the key from an environment
  variable; it never contains the key.

Roles come from `teamPermissions` in config/mapshq.ts (see [teams.md](teams.md)). Every role with
`keys.view` sees the list. A member without `keys.manage` who tries a change is refused by the API;
the page then hides its controls and says who manages keys. A role without `keys.view`, a second
factor the team requires ([security.md](security.md)), or terms the team has not accepted is
explained in place of the list, with a link to fix it where there is one.

Every create, change, rotation and revocation is written to the audit log
([audit-log.md](audit-log.md)) as `api_key.created`, `api_key.updated`, `api_key.rotated` or
`api_key.revoked`. Rotations and revocations are also sent to customer webhooks
([webhooks.md](webhooks.md)).

Each of those changes is also emailed to the team's owners and admins who have not turned off the
**API key changes** notice in their notification settings. The email names the project and the key
by its label and last four characters, never the key or its hint, says which fields changed, and for
a rotation when the previous key stops working; it links back to this page.

## Endpoints

All under `/api/projects`, signed in, for the current team. Another team's project or key answers
404.

| Endpoint | Permission | What it does |
|---|---|---|
| `GET /api/projects` | `keys.view` | The team's projects, newest first; `?archived=1` includes archived ones |
| `POST /api/projects` `{ name }` | `projects.manage` | Creates a project |
| `GET /api/projects/{project}/keys` | `keys.view` | `{ data: [key] }`, hints only |
| `POST /api/projects/{project}/keys` | `keys.manage` | Creates a key; `201 { data: { ...key, key } }` |
| `PATCH /api/projects/{project}/keys/{key}` | `keys.manage` | Changes `name`, `scopes`, `allowed_origins` or `allowed_ips` |
| `POST /api/projects/{project}/keys/{key}/rotate` `{ overlap_seconds? }` | `keys.manage` | `201 { data: { ...key, key, previousKeyValidUntil } }`; `overlap_seconds` is one of `keys.rotationOverlapChoices` |
| `POST /api/projects/{project}/keys/{key}/revoke` | `keys.manage` | `{ data: { id, revoked: true } }` |

A key is `{ id, name, kind, prefix, hint, scopes, allowedOrigins, allowedIps, expiresAt,
lastUsedAt, revokedAt, createdAt }`; the list adds `usage_14d`, its billed units per day over the last
14 days, oldest first and today last. Creating takes `{ name, kind, scopes?, allowed_origins?,
allowed_ips?, expires_at? }`; without scopes a publishable key gets `geocode` and a secret key every
scope but `usage:read` and `debug`.

| Status | When |
|---|---|
| 409 | The project is archived; the key is revoked (edit, rotate) or suspended (rotate); or the project already has `keys.maxPerProject` active keys (create, rotate). A rotated key counts until its overlap ends |
| 422 | A missing or overlong name, an unknown scope, a scope a publishable key cannot hold, a publishable key without an origin, an origin on a secret key or an IP range on a publishable one, a malformed origin or IP range, an expiry in the past, or an `overlap_seconds` that is not one of the choices |
