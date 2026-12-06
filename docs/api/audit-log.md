# Audit log

Who changed what in a team, and when (#85). The team's owners and admins read it
(`audit.view` in `config/mapshq.ts`); nobody can change or delete an entry.

```http
GET /api/audit-log?action=api_key.*&limit=50
```

```json
{
  "data": [
    {
      "id": 1042,
      "action": "api_key.rotated",
      "description": "Rotated an API key",
      "actor": { "user_id": 7, "causer": "User:7" },
      "target": { "type": "ApiKey", "id": 31 },
      "properties": { "key": "9f0c…", "name": "Server", "kind": "secret", "hint": "…4f2a", "project": "c1d2…", "successor": "77ab…" },
      "changes": null,
      "ip_address": "203.0.113.4",
      "request_id": "a68e3c9896b84bb0-01",
      "created_at": "2026-12-04T05:45:10.000Z"
    }
  ],
  "next_before": 1041
}
```

## Filters

| Parameter | Takes |
|---|---|
| `actor` | A user id, or `system` for what Stripe and scheduled jobs did |
| `action` | An action (`api_key.rotated`), or every action of a kind (`api_key.*`) |
| `target` | A type (`ApiKey`) or a type and id (`ApiKey:31`) |
| `from`, `to` | Dates, inclusive; a bare date (`2026-12-01`) covers the whole day |
| `limit` | 1 to 100, default 50 |
| `before` | The `next_before` of the previous page; `null` there means the last page |

Entries are newest first. A parameter that does not fit answers 422.

## What is recorded

| Action | When |
|---|---|
| `project.created`, `project.updated`, `project.deleted` | A project is created, renamed, archived or restored |
| `api_key.created` | A key is created; its secret was shown once, in that response |
| `api_key.updated` | A key's name, scopes or restrictions change, with `changes` |
| `api_key.rotated` | A key is replaced; `successor` is the new key |
| `api_key.revoked` | A key is revoked |
| `team.member_invited`, `team.invitation_revoked`, `team.member_joined` | Invitations |
| `team.member_updated`, `team.member_removed`, `team.member_left` | Roles and membership, with `changes` on a role change |
| `team.ownership_transferred` | The owner hands the team over |
| `billing.plan_change_requested`, `billing.plan_change_cancelled`, `billing.cancelled`, `billing.resumed` | A member changes the plan |
| `subscription.started`, `subscription.plan_changed`, `subscription.status_changed` | Stripe changes the subscription (`system`) |
| `webhook.created`, `webhook.updated`, `webhook.deleted`, `webhook.enabled`, `webhook.disabled`, `webhook.secret_rotated` | A member manages a [webhook endpoint](webhooks.md); `properties.endpoint` is its id |
| `webhook.auto_disabled` | An endpoint is switched off after failing too many times in a row (`system`) |

A member's own sign-in changes (two-factor authentication, passkeys) are in their own
feed, `GET /api/activities`, not the team's.

**Never recorded:** a key or its hash, a webhook signing secret, passwords, tokens, invitation token hashes,
or card details. A key appears by its id, name and hint (its last characters) only.

**Retention:** entries are deleted after `privacy.retention.auditLogDays` (365) by
`PruneAuditLogJob`, daily; the privacy policy states the same period.

Tested in `tests/feature/accounts/audit-log.test.ts`.
