# Runbook: telling customers about an incident (#106)

What to publish on [status.mapshq.org](https://status.mapshq.org), and when. Fixing the problem comes
from the other runbooks; this one is about saying so. StatusHQ holds the page and its incidents, and
the companion app is told when one opens and resolves.

## Severity

| Severity | When | Publish within | Update every |
|---|---|---|---|
| **Outage** | `/v1` is down or failing for most requests, or map tiles do not load | 15 minutes | 30 minutes |
| **Degraded** | Search answers without typo tolerance (`X-MapsHQ-Degraded`), is slow for more than 30 minutes, or one component is down while search works | 30 minutes | 2 hours |
| **Minor** | The dashboard, docs or webhooks are affected and the API is not; a data release is late | the same working day | when something changes |
| **Maintenance** | Planned work that customers could notice | 3 days before | at the start and the end |

An alert that pages ([slo.md](../operations/slo.md)) is at least Degraded once a second check confirms
it. Do not wait for the cause before publishing.

## Who publishes

Whoever is handling the alert opens the incident and posts the updates. They need a StatusHQ account
in the MapsHQ workspace with permission to manage incidents. The owner decides on anything that
names a customer, admits a data or security problem, or promises a credit.

## Rules for the text

- Say what a customer sees, then what they can do. Name the endpoint, not the service behind it.
- Give times in UTC, and say when the next update comes. Post it even when nothing changed.
- State a cause only once it is known.
- Never include customer names, addresses, queries, keys or host names.

## Templates

**Opened, outage**

> **Search API unavailable.** Since 14:05 UTC, requests to `/v1/suggest` and `/v1/search` fail with a
> 503. Map tiles and the dashboard are not affected. We are working on it. Next update by 14:50 UTC.

**Opened, degraded**

> **Search is answering with reduced matching.** Since 14:05 UTC, `/v1/suggest` finds addresses as
> typed but does not correct typos. Affected answers carry `X-MapsHQ-Degraded: 1`. No change is needed
> in your integration. Next update by 16:30 UTC.

**Update, cause found**

> We found the cause: a new index release used more memory than planned. We are switching back to the
> previous release, which takes about 10 minutes. Next update by 15:15 UTC.

**Update, watching**

> `/v1/suggest` has answered normally since 15:08 UTC. We are watching it before closing this
> incident. Next update by 16:00 UTC.

**Resolved**

> **Resolved.** The Search API was unavailable from 14:05 to 15:08 UTC. A new index release used more
> memory than planned, and we switched back to the previous one. Failed requests were not billed.

**Maintenance**

> **Planned maintenance on 14 January, 06:00 to 06:30 UTC.** We are replacing the search host. Search
> may answer without typo correction for a few minutes. No action is needed.

## Afterwards

1. For an Outage, write what happened, how it was found, what fixed it and what will stop it
   returning, and link that from the incident within five working days.
2. Check the month's availability (`monthlySlo`, [slo.md](../operations/slo.md)). Credits follow from the
   measurement, not from the incident.
3. File an issue for each follow-up.
