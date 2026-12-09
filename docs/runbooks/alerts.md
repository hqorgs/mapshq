# Production Alarms & Budget Alerts Runbook (#96)

Every production host alarm, custom memory signal, and AWS budget alert routes
to operations email via CommsHQ (`MAPS_SLO_ALERT_EMAIL`) and mirrors into BugHQ
so infrastructure incidents appear beside application errors.

## Alarm Catalogue

| Alarm | Metric / Source | Threshold | Window | Routing | First Response |
|---|---|---|---|---|---|
| **EC2 Status Check Failed** | CloudWatch `StatusCheckFailed` | `>= 1` | 2 consecutive 1-min periods | CommsHQ + BugHQ | Check AWS EC2 console status; if instance check failed reboot via SSM, if system check failed stop/start or restore via `docs/runbooks/restore.md`. |
| **High CPU Utilization** | CloudWatch `CPUUtilization` | `> 85%` | 10 minutes | CommsHQ + BugHQ | Inspect `/v1` traffic spike and abuse queue (`/admin/abuse`), verify Cloudflare edge caching (#62), check `docs/runbooks/traffic.md`. |
| **Host Memory Pressure** | `compute.monitoring.alerts` RAM | `> 90%` | 5 minutes | CommsHQ + BugHQ | Run `free -h` and `systemctl status typesense-server mapshq-api mapshq-main`; confirm Tier 2 page cache isn't starved (`docs/runbooks/memory.md`). |
| **Typesense Resident Memory** | `CheckTypesenseMemoryJob` (every 5 min) | `>= 80%` warn / `>= 90%` crit of 3.0 GiB budget | Immediate | CommsHQ + BugHQ | Check for unpruned old collections (`./buddy maps:releases` / `PruneEngineReleasesJob`), verify `memoryHigh: 3.3G` has not been hit (`docs/runbooks/memory.md`). |
| **Data Volume Disk (`/data`)** | `compute.monitoring.alerts` disk | `> 80%` | 5 minutes | CommsHQ + BugHQ | Check `/data/maps/releases` for stale release directories past retention (`keep: 3`), check `/data/typesense` snapshot cleanup. |
| **Root Volume Disk (`/`)** | `compute.monitoring.alerts` disk | `> 80%` | 5 minutes | CommsHQ + BugHQ | Check journald (`journalctl --disk-usage`), `/tmp` leftover restore files, and `storage/logs`. |
| **Network Bandwidth Spike** | `compute.monitoring.alerts` bandwidth | `> 80%` sustained | 10 minutes | CommsHQ + BugHQ | Verify origin secret header (`X-Origin-Verify`) is blocking direct bypass traffic and inspect top API keys in `/admin/customers`. |
| **Backup Freshness / Restore** | `VerifyBackupJob` + `GET /api/health/backup` | Age `> 26h` or verify fail | Daily | StatusHQ + BugHQ | Inspect latest dump in the backups bucket, re-run backup script, and check `docs/runbooks/restore.md`. |
| **Production Monthly AWS Budget** | AWS Budgets (tag `project=mapshq`) | `80%` actual / `100%` forecast | Monthly | CommsHQ + BugHQ | Open AWS Cost Explorer filtered by `project=mapshq` and compare against `./buddy maps:capacity` (#98). |
| **Build Region Leak Guard (`us-west-2`)** | AWS Budgets (build region) | Daily / low cap | Daily | CommsHQ + BugHQ | Immediately inspect EC2 in `us-west-2` for any un-terminated builder instance (#38) and terminate it. |

## Forcing & Verifying Alerts

1. **Typesense memory signal**: run `bun test tests/unit/ops/typesense-memory-alert.test.ts` locally; in staging/production lower `budgetBytes` temporarily on a one-off `CheckTypesenseMemoryJob` dispatch and confirm arrival in BugHQ and CommsHQ.
2. **CloudWatch & Budget alarms**: use `aws cloudwatch set-alarm-state --alarm-name <name> --state-value ALARM --state-reason "drill"` and confirm delivery to both email and BugHQ.
