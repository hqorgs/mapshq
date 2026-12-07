# Teams: members, roles and invitations

A team owns its projects, keys, plan and usage. Each member holds one role, and what a
role may do is one matrix, `teamPermissions` in `config/mapshq.ts` (#84):

| Permission | owner | admin | billing | member | viewer |
|---|---|---|---|---|---|
| `keys.view`: list a project's keys | yes | yes | | yes | yes |
| `keys.manage`: create, change, rotate and revoke keys | yes | yes | | yes | |
| `projects.manage`: create, rename, archive and restore projects | yes | yes | | yes | |
| `billing.manage`: plan, checkout, portal and invoices (`/api/billing`) | yes | | yes | | |
| `usage.view`: usage reports | yes | yes | yes | yes | yes |
| `playground.use`: run queries in the dashboard playground, billed to the team | yes | yes | | yes | |
| `members.manage`: invite, change roles, remove members | yes | yes | | | |
| `audit.view`: the audit log ([audit-log.md](audit-log.md)) | yes | yes | | | |
| `webhooks.manage`: webhook endpoints ([webhooks.md](webhooks.md)) | yes | yes | | yes | |
| `batches.download`: download batch results in the dashboard ([batch.md](batch.md)) | yes | yes | | yes | |
| `terms.accept`: accept the terms of service for the team | yes | yes | | | |

Routes take a permission as `team:<roles>` middleware through `teamCan()`
(`app/Support/team-permissions.ts`), so a role without it gets 403. The roles themselves are
`teams.roles` in `config/auth.ts`.

## Managing people

The framework's team routes, for the team's owners and admins (`teams.managers` in
`config/auth.ts`, kept equal to `members.manage`):

| Method and path | Does |
|---|---|
| `GET /api/teams/{id}/people` | Members and pending invitations |
| `POST /api/teams/{id}/invitations` `{ email, role }` | Invite by email; the link is single use and expires in 7 days |
| `POST /api/teams/{id}/invitations/{invitationId}/resend` | Send a pending invitation again |
| `DELETE /api/teams/{id}/invitations/{invitationId}` | Revoke a pending invitation |
| `PATCH /api/teams/{id}/members/{memberId}` `{ role?, status? }` | Change a role or suspend a member |
| `DELETE /api/teams/{id}/members/{memberId}` | Remove a member |
| `POST /api/team-invitations/{token}/accept` | The invitee joins, signed in with the invited email |
| `POST /api/teams/{id}/leave` | Leave the team |
| `POST /api/teams/{id}/transfer-ownership` | The owner hands the team to another member, after re-entering their password or a passkey |

Nobody grants or removes `owner` through these routes: only a transfer moves it, and the last
owner cannot leave. Someone outside the team gets 404.

**Seats** are the plan's `limits.seats` (`config/saas.ts`: Free 1, Pro 5, Business 20). Active
members and pending invitations each take one; an invitation past the limit is refused with 402.

The framework's `/api/team-members`, `/api/team-invitations` and `/api/teams` model routes are
read-only: they know which team a caller is in but not what their role allows.

Tested in `tests/feature/accounts/members.test.ts`.

## Requiring two-factor authentication

Owners and admins can require every member to sign in with an authenticator app or a passkey
before they manage keys: see [security.md](security.md#requiring-it-of-a-whole-team).
