# SLOs, Alerting & On-Call Runbooks (`#111`)

## Service Level Objectives (Launch Single-Box + EU Replica)
| Signal | Objective | Measurement |
|---|---|---|
| `/v1/suggest` p95 latency | ≤ 60 ms (edge warm), ≤ 120 ms (origin) | StatusHQ + `RequestStat` |
| `/v1/search`, `/v1/reverse`, `/v1/verify` p95 latency | ≤ 120 ms (origin) | `RequestStat` |
| Monthly API availability | 99.5% Free, 99.9% Pro, 99.95% Business (multi-node) | StatusHQ probes (`#107`) |
| Tile freshness | ≤ 8 days behind weekly build | `CheckTileFreshnessJob` (`#170`) |
| Index freshness | Monthly refresh completed with 0 golden regressions | `ReleaseGate` (`#40`) |

## Health and readiness (#68)

The framework serves two endpoints:

- `GET /api/health/live` says the process answers. It touches no dependency. Restart policies use it, so a box is never restarted for an outage a restart cannot fix.
- `GET /api/health/ready` (and its alias `GET /api/health`) runs every probe and answers 503 when a required one fails. Traffic, the replacement-instance refresh (#41) and StatusHQ use it.

Readiness checks the database and cache, plus the search probes in `config/health.ts` (`app/Health/probes.ts`). Each probe has an 800 ms deadline and the answer is reused for 2 s (`config/mapshq.ts` → `health`), so the endpoint answers within a second even when a dependency hangs.

| Failing probe | Meaning | What to do |
|---|---|---|
| `search-engine` | Typesense did not answer, answered that it is not ready, or serves no release. After a restart it rebuilds its in-memory index for 20 to 70 minutes and stays here until it finishes. | `./buddy search:status` for the engine's own answer and memory. If it is loading, wait; liveness stays green. If it is down, see runbook 1. |
| `address-store` | No Tier 2 release is open, or its workers did not answer a lookup in time. | Check the release directory the pointer names exists and is readable, then the worker logs. See runbook 2. |
| `release` | No release pointer, or Tier 1 or Tier 2 serves a release other than the one the pointer names: a swap half done. | Re-run the swap (#41), or point back at the release both tiers serve. |

The report names the failing probe and says `failed` or `timeout`. The probe's own reason (`engine-unavailable`, `no-active-release`, `store-missing`, `store-unavailable`, `no-release-pointer`, `release-mismatch`) is in `SearchNotReady.reason`. It is not in the response yet. Stacks 9ecd6838a0 lets a probe publish a reason such as `warming` (Typesense still loading, as against down); readiness will show it once MapsHQ runs a published Stacks release with that change.

## On-Call Runbooks
1. **Typesense OOM or Unreachable**: `GET /api/health/ready` shows `search-engine` failing, and `/v1` answers 503 `unavailable` without taking Bun down. Check Typesense's memory (`systemctl status typesense-server`, `./buddy search:status`), restart the service, then watch readiness until `search-engine` is healthy again.
2. **Tier 2 SQLite Latency Spike**: Check EBS IOPS and the page cache (`free -m`) and the `MAPS_STORE_WORKERS` setting, and look for slow lookups in LogHQ.
3. **Abuse / Scraping Spike**: Review `/admin/abuse` (`DetectEnumerationJob`), check the WAF's detection log (`docs/operations/waf.md`), and suspend the key or team at `/admin/customers`.
4. **Tile Freshness Alert**: Follow `docs/runbooks/tiles.md`.
5. **Stripe Webhook / Billing Desync**: Run `./buddy queue:work` or trigger `ReconcileSubscriptionsJob` to repair state from Stripe.
