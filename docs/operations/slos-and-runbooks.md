# SLOs, Alerting & On-Call Runbooks (`#111`)

## Service Level Objectives (Launch Single-Box + EU Replica)
| Signal | Objective | Measurement |
|---|---|---|
| `/v1/suggest` p95 latency | ≤ 60 ms (edge warm), ≤ 120 ms (origin) | StatusHQ + `RequestStat` |
| `/v1/search`, `/v1/reverse`, `/v1/verify` p95 latency | ≤ 120 ms (origin) | `RequestStat` |
| Monthly API availability | 99.5% Free, 99.9% Pro, 99.95% Business (multi-node) | StatusHQ probes (`#107`) |
| Tile freshness | ≤ 8 days behind weekly build | `CheckTileFreshnessJob` (`#170`) |
| Index freshness | Monthly refresh completed with 0 golden regressions | `ReleaseGate` (`#40`) |

## On-Call Runbooks
1. **Typesense OOM or Unreachable**: Check `GET /health/ready`; Tier 1 returns 503 `unavailable` cleanly without crashing Bun. Verify Typesense RSS (`systemctl status typesense-server`), restart service, verify active alias via `./buddy maps:status`.
2. **Tier 2 SQLite Latency Spike**: Check EBS IOPS & page cache (`free -m`), confirm `MAPS_STORE_WORKERS=2`, inspect slow queries in LogHQ.
3. **Abuse / Scraping Spike**: Review `/admin/abuse` (`DetectEnumerationJob`), verify Cloudflare WAF rate limits (`docs/security/waf-rules.md`), suspend offending key or team via `/admin/customers`.
4. **Tile Freshness Alert**: Follow `docs/runbooks/tiles.md`.
5. **Stripe Webhook / Billing Desync**: Run `./buddy queue:work` or trigger `ReconcileSubscriptionsJob` to repair state from Stripe.
