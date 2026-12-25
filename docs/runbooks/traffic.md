# Runbook: traffic, edge and billing incidents (#111)

Alerts: `fast-burn` or `slow-burn` with a traffic cause, `queue-backlog` (ticket), and StatusHQ
failures that are not the API itself.

## Traffic spike or scraping

Signs: request counts far above normal in `request_windows`, 429s climbing, one key or team
dominating `/admin/customers`, or the enumeration alerts from `DetectEnumerationJob`.

1. **Who.** `/admin/abuse` scores keys sweeping the index through typeahead (#67). The request
   log in LogHQ has the key, team and country of each logged answer (`docs/operations/logging.md`).
2. **A paying customer's real traffic.** Rate limits per plan already cap each key. If the spike is
   legitimate and the box keeps up, leave it. If it does not keep up, contact the customer before
   anything else.
3. **Scraping or abuse.** Suspend the key, or the team, at `/admin/customers`; it takes effect at
   once. The WAF (`docs/operations/waf.md`) blocks by pattern at the edge; check its detection log
   before adding a rule.
4. **Unkeyed floods** at the public pages: Cloudflare's security settings for the zone (rate
   limiting, under-attack mode). `/v1` refuses requests without a key before doing any work.

## Certificate failure

The edge talks to the host over TLS with Full (strict) validation, so an expired or missing
certificate on the host shows up as Cloudflare 526 errors for every visitor.

```bash
curl -sI https://api.mapshq.org/api/health/live | head -1
journalctl -u rpx-gateway --since '1 hour ago' | grep -i -E 'acme|cert' | tail -20
systemctl status rpx-cert-renew.timer rpx-cert-renew.service
```

Certificates are issued and renewed on the host by rpx through Let's Encrypt (`DEPLOY.md`).
Renewal needs port 80 reachable for the challenge, which is why it stays open to the world. If
renewal failed, the journal says why; fix the cause and run the renew service again
(`sudo systemctl start rpx-cert-renew.service`). The host serves every HQ app, so check theirs
too.

## Cloudflare outage

Every MapsHQ hostname goes through Cloudflare, and the host refuses requests that did not come
through it (origin lockdown). There is no way around the edge during an outage, by design.

1. Confirm it is Cloudflare: `https://www.cloudflarestatus.com`, and whether other sites behind
   Cloudflare fail the same way.
2. Post on `status.mapshq.org`, naming the upstream incident.
3. Wait. Do not turn off the proxy or the origin check to route around it: that exposes the
   host's address and takes down the protection the edge gives.

Tiles are served by the tiles Worker on Cloudflare too (`docs/runbooks/tiles.md`) and fail at
the same time.

## Payment webhook backlog

Stripe's webhooks are handled as they arrive at `POST /webhooks/payments`
(`app/Billing/webhooks.ts`). A handler that fails returns an error and Stripe retries the delivery
for up to three days, so a failure delays plan changes; it does not lose them. What they trigger
afterwards (mail, customer webhooks) runs on the queue.

`queue-backlog` means the oldest runnable job has waited more than 15 minutes. On the host, from
`/var/www/mapshq-main/current`:

```bash
systemctl list-units 'mapshq-main-queue-*'  # are the workers running
sudo ./buddy queue:status                   # how many jobs wait, run and failed
sudo ./buddy queue:list --status pending    # what is waiting
sudo ./buddy queue:failed                   # what failed, and why
journalctl -u 'mapshq-main-queue-*' --since '30 min ago' | tail -50
```

- **No worker running.** Each worker is a unit of its own; restart them
  (`sudo systemctl restart mapshq-main-queue-0 mapshq-main-queue-1`).
- **A job class failing over and over.** `queue:failed` shows the error; BugHQ has the stack trace
  (failed jobs are reported once their tries run out). Fix the cause, then `queue:retry`.
- **Stripe deliveries failing.** Stripe's dashboard (Developers → Webhooks) lists failed
  deliveries and their responses. Once the cause is fixed, Stripe's retries catch up, and
  `ReconcileSubscriptionsJob` repairs any subscription row still out of step with Stripe on its
  daily run.

## After

Record the cause in the incident and the monthly review (`docs/operations/slo.md`). A new kind of
abuse gets a detection rule or WAF rule, not just a suspension.
