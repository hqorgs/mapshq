# Signing in securely: two-factor authentication and passkeys

Accounts control API keys and billing, so MapsHQ offers two kinds of strong sign-in (#72):

- **An authenticator app** (TOTP): after the password, a six-digit code from an app such as
  1Password, Google Authenticator or Authy.
- **Passkeys**: a fingerprint, face or device PIN in place of the password and the code.
  "Sign in with a passkey" is on the login page.

Both are managed at **Dashboard → Settings → Security** (`/dashboard/settings/security`).

## The authenticator app

Turning it on shows a QR code (and the key, for typing in), then asks for a code from the app.
Once that code is right, the page shows **ten recovery codes, once**. Each works one time in
place of a code from the app, for when the phone is lost.

| What | Needs |
|---|---|
| Turn it on | A code from the app |
| Make new recovery codes (the old ones stop working) | A current code from the app, or an unused recovery code |
| Turn it off | The account password |

## Passkeys

Add as many as you like, each with a name ("Work laptop"); unnamed ones are called "Passkey"
or "Synced passkey". Rename them at any time. Removing one of several needs nothing more;
removing the **last** one needs the account password, so an account is never left without a
way in.

A passkey stands in for both the password and the authenticator code, so signing in with
one never asks for a code.

## Requiring it of a whole team

A team's owners and admins can require every member to have a second factor, either an
authenticator app or a passkey, at the bottom of the security page. Turning it on needs the person
doing it to have one already.

With it on, a member without one is sent to the security page before key management: the
dashboard redirects them, and the API answers:

```json
{ "code": "two_factor_required", "message": "Your team requires two-factor authentication. …", "enrol_url": "/dashboard/settings/security" }
```

with status 403, on every `/api/projects/…` route and on approving an app connection
([hq-connect.md](./hq-connect.md)), both of which hand out keys. The team's API keys keep
working: the public `/v1` API is authenticated by key, not by person.

| Method and path | Who | Does |
|---|---|---|
| `GET /api/team/security` | Any member | `{ require_two_factor, has_second_factor, can_manage }` for the current team |
| `PATCH /api/team/security` `{ require_two_factor }` | Owners and admins | Turns the requirement on or off; 409 `two_factor_required` when turning it on without a second factor of one's own |

Each change is in the team's [audit log](./audit-log.md) as `team.two_factor_required` or
`team.two_factor_not_required`.

## Emails

Every change to how an account signs in is emailed to its holder, whatever their notification
settings, so a change they did not make is noticed: two-factor authentication turned on or
off, new recovery codes, a passkey added or removed. The email says what changed and when,
and links to the security page; it never contains a code.

## Routes

These are the framework's own auth routes; the security page is their interface.

| Method and path | Does |
|---|---|
| `POST /generate-two-factor-secret` | Starts setup: the secret, its `otpauth://` URI and a QR code |
| `POST /enable-two-factor` `{ code }` | Confirms setup; answers the recovery codes once |
| `GET /two-factor` | `{ enabled, recovery_codes_remaining }` |
| `POST /two-factor/recovery-codes` `{ code }` | New recovery codes |
| `POST /disable-two-factor` `{ password }` | Turns it off |
| `POST /verify-two-factor-login` `{ challenge_token, code }` | The second sign-in step |
| `POST /auth/passkeys/registration/options`, then `POST /auth/passkeys/registration` `{ ceremony, credential, name? }` | Adds a passkey |
| `GET /auth/passkeys` | `{ passkeys: [{ id, name, device, synced, created_at, last_used_at }] }` |
| `PATCH /auth/passkeys/{id}` `{ name }` | Renames one |
| `DELETE /auth/passkeys/{id}` `{ password? }` | Removes one; the last needs the password |
| `POST /auth/passkeys/authentication/options`, then `POST /auth/passkeys/authentication` | Signs in with a passkey |

The passkey relying party is MapsHQ at the site's own origin, from `APP_URL`. Set
`PASSKEY_ORIGIN` only when the site is served from a different origin.
