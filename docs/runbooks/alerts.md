# Alarms and budget alerts (#96)

Every infrastructure alert reaches ops the same three ways: a mail to `ALERTS_EMAIL` (alerts@stacksjs.com) through
CommsHQ, a post to the #alerts Discord channel (`ALERTS_DISCORD_WEBHOOK_URL`, through Stacks' `sendAlert`), and an
`InfrastructureAlertError` in BugHQ beside the application's errors (`app/Ops/alerts.ts`). Both settings are the
app's `notification.alerts` config. A cleared CloudWatch alarm or a resource back under its threshold is mailed and
posted as `[MapsHQ RESOLVED]` and not reported.

Three paths lead there:

- **CloudWatch alarms and AWS budgets** notify the SNS topic `mapshq-production-alarms`
  (us-east-1). Its subscribers are alerts@stacksjs.com, mailed by SNS directly, and `POST https://mapshq.org/api/ops/alarms`
  (`app/Actions/Ops/AlarmNotificationAction.ts`), which accepts only messages SNS signed for that
  topic, confirms the subscription itself, and raises the alert. All of it is declared in
  `config/cloud.ts` and converged by every deploy (`compute.monitoring.alarms`, `budget`,
  `budgets`).
- **Scheduled checks** on the host: `CheckHostResourcesJob`, `CheckTypesenseMemoryJob` and
  `CheckSiteMemoryJob`, every five minutes (`app/Scheduler.ts`).
- **Backups**: the scheduler's failure hook on `db:backup` and `db:restore-test`
  (see [restore.md](restore.md#when-a-backup-or-restore-test-fails)).

MapsHQ runs as a tenant on the shared HQ host `hq-production-app` (`i-06d547dac57cbc51e`). Its
alarms watch that instance but never recover it (moving it is HQ's call), and HQ's own alarms
(`hq-production-app-*`) and DLM snapshots are separate.

## Catalogue

| Alarm | Source | Threshold | First response |
|---|---|---|---|
| [Instance status check](#instance-status-check) | CloudWatch `StatusCheckFailed_Instance`, `mapshq-production-box-instance-status-check` | ≥ 1 for 2 × 1 min; missing data counts | [below](#instance-status-check) |
| [System status check](#system-status-check) | CloudWatch `StatusCheckFailed_System`, `mapshq-production-box-system-status-check` | ≥ 1 for 2 × 1 min | [below](#system-status-check) |
| [CPU](#cpu) | CloudWatch `CPUUtilization`, `mapshq-production-box-cpu` | ≥ 85% average for 2 × 5 min | [below](#cpu) |
| [Network out](#network-out) | CloudWatch `NetworkOut`, `mapshq-production-box-network-out` | ≥ 20 GB sent in an hour | [below](#network-out) |
| [Host memory](#host-memory) | `CheckHostResourcesJob` (`/proc/meminfo`) | ≥ 90% used | [below](#host-memory) |
| [Root disk](#root-disk) | `CheckHostResourcesJob` (`/`) | ≥ 80% used | [below](#root-disk) |
| [Data disk](#data-disk) | `CheckHostResourcesJob` (`/data`) | ≥ 80% used | [below](#data-disk) |
| [Typesense memory](#typesense-memory) | `CheckTypesenseMemoryJob` (the `ts-cloud-typesense` cgroup) | index memory ≥ 80% warn, ≥ 90% critical of `memoryHigh`; stalled on memory ≥ 5% warn, ≥ 20% critical of five minutes | [below](#typesense-memory) |
| [Website and API memory](memory.md#4-the-bun-processes) | `CheckSiteMemoryJob` (the `mapshq-main` and `mapshq-api` cgroups) | memory needed, swap included, ≥ 85% warn, ≥ 100% critical of `memoryHigh`; stalled on memory ≥ 5% warn, ≥ 20% critical of five minutes | [memory.md](memory.md#4-the-bun-processes) |
| [Monthly budget](#monthly-budget) | AWS Budgets `ts-cloud-mapshq`, cost tagged `Project=mapshq`, before credits | $50: 80% actual, 100% forecast | [below](#monthly-budget) |
| [Build-region budget](#build-region-budget) | AWS Budgets `ts-cloud-mapshq.build-region`, `Project=mapshq` in us-west-2 | $15: 50% and 100% actual | [below](#build-region-budget) |
| Backup or restore test failed | scheduler failure hook | any failure | [restore.md](restore.md#when-a-backup-or-restore-test-fails) |
| Backup freshness | StatusHQ on `GET /api/health/backup` | newest restore test or dump older than 26 h, or failed | [restore.md](restore.md#when-a-backup-or-restore-test-fails) |

The budgets count usage before credits (`includeCredits` is off): the account's bill is paid by
credits, and a budget counting them would never fire. Their figures are interim until #98 measures
the real cost; MapsHQ is not billed for the shared host, so they cover the builder, the buckets and
transfer.

## First response

### Instance status check

The OS on `hq-production-app` stopped answering. Every HQ app on it is down, not only MapsHQ.

1. `aws ec2 describe-instance-status --instance-ids i-06d547dac57cbc51e --include-all-instances`
2. Tell the HQ host owner; a reboot (`aws ec2 reboot-instances`) is theirs to make.
3. If the host is lost, follow [restore.md](restore.md).

### System status check

The hardware under the host is impaired. HQ's own `hq-production-app-system-auto-recover` alarm
recovers the instance; MapsHQ's only notifies. Wait for the recovery, then check
`https://mapshq.org/api/health/ready`.

### CPU

1. `ssh ubuntu@184.197.11.148 'top -bn1 | head -20'` to see which process.
2. A MapsHQ process: check `/admin/abuse` and the top keys in `/admin/customers` for a scrape, and
   that Cloudflare still caches (`docs/runbooks/traffic.md`).
3. Another HQ app: tell its owner.

### Network out

The host sent more than 20 GB in an hour. Cloudflare caches the bulk of MapsHQ's traffic, so this is
usually a scrape that bypasses the cache or a runaway sync.

1. Check that `X-Origin-Verify` still refuses direct requests (DEPLOY.md, "Checking the edge").
2. Look at the top keys in `/admin/customers` and `/admin/abuse`.
3. `ssh ubuntu@184.197.11.148 'sudo ss -tnpiOH state established'` lists each connection with its
   process (`users:`) and the bytes it has sent (`bytes_sent:`). Run it twice, a few seconds apart:
   the process whose numbers climb is the one sending.

### Host memory

1. `ssh ubuntu@184.197.11.148 'free -h; systemctl status ts-cloud-typesense mapshq-api@* mapshq-main@*'`
2. MapsHQ's share is set in `config/cloud.ts` (`memoryHigh`/`memoryMax`) and
   `docs/runbooks/memory.md`; a MapsHQ process over its share is restarted by systemd.

### Root disk

`ssh ubuntu@184.197.11.148 'sudo du -xh / --max-depth=2 | sort -h | tail; journalctl --disk-usage'`.
Old releases under `/var/www/*/releases` are pruned by ts-cloud's host cleanup; journald and `/tmp`
are the usual causes.

### Data disk

`/data` holds Postgres, Typesense, `/data/maps/releases` and `/data/maps/current`. Check
`sudo du -h /data --max-depth=2 | sort -h | tail`. Releases past `keep: 3` are pruned by
`PruneEngineReleasesJob`; a release directory left by a failed publish can be removed by hand once
`/data/maps/current.json` no longer names it.

### Typesense memory

The check reads Typesense's systemd cgroup (`/sys/fs/cgroup/system.slice/ts-cloud-typesense.service`),
so it measures against the limits the unit really has (`memoryHigh` / `memoryMax` in `config/cloud.ts`).

- **Index memory** is the cgroup's `anon`: the collections Typesense holds, which it cannot give
  back. Each loaded release adds about 2.7 GB; two (the live one and the previous one, kept for
  `release.keepPreviousHours`) are about 5.4 GB of the HQ host's 7500M. A third, about 8.1 GB,
  passes `memoryHigh`, where the kernel throttles every Typesense thread, and nears `memoryMax`. Look for collections no release serves (`PruneEngineReleasesJob`), and do not publish while
  the previous release is still loaded.
- **Stalled on memory** is `memory.pressure` `some avg300`: the share of the last five minutes a
  Typesense thread waited on memory. This is what makes searches overrun their deadline.

Page cache is not counted. After an import the cgroup sits at `memoryHigh` with the import's files
cached, and `memory.events` `high` climbs into the thousands, while the stall time stays near zero:
the kernel drops clean cache cheaply. A climbing `high` count is not by itself a problem; stalls are.

```sh
C=/sys/fs/cgroup/system.slice/ts-cloud-typesense.service
grep -E '^(anon|file) ' $C/memory.stat; cat $C/memory.high $C/memory.events $C/memory.pressure
```

### Monthly budget

Open Cost Explorer filtered by tag `Project = mapshq`, grouped by service, with record type Usage.
A builder, a snapshot or a bucket that should not be there is the usual cause; compare with #98.

### Build-region budget

A builder was probably left running. In us-west-2:
`aws ec2 describe-instances --region us-west-2 --filters Name=tag:Project,Values=mapshq Name=instance-state-name,Values=running`.
`ReapBuilderJob` terminates builders past `maxAgeHours`; terminate one it missed with
`aws ec2 terminate-instances`, then read the run's log under `s3://mapshq-artifacts/jobs/index-build/`.

## Forcing an alarm

CloudWatch: `aws cloudwatch set-alarm-state --alarm-name <name> --state-value ALARM --state-reason "drill"`
(it returns to its real state at the next evaluation). Budgets cannot be forced; a budget's
notification path is the same topic, so it is proven by a message published to the topic, and the
budget itself by `aws budgets describe-budgets`. Host and Typesense checks: dispatch the job with
lowered thresholds (`CheckHostResourcesJob` with `{ memoryPercent: 1 }`, `CheckTypesenseMemoryJob`
with a small `limitBytes`, such as `{ limitBytes: 1048576 }`).

### Record

Drill of 2026-12-12 (#96). "SNS mail" is the topic's own email subscription to the alert address;
"CommsHQ mail" is the app's alert mail from `raiseAlert`. Times are UTC.

| Alarm | Forced | Mail | Discord | BugHQ |
|---|---|---|---|---|
| `mapshq-production-box-cpu` | `set-alarm-state` 00:50:18, back to OK 00:51:28 | SNS mail: ALARM and OK arrived. CommsHQ mail: failed, no `COMMSHQ_KEY` | ALARM and OK posted | not connected (no `BUGHQ_KEY`) |
| `mapshq-production-box-instance-status-check` | 00:50:39, OK 00:51:35 | SNS mail: both arrived. CommsHQ mail: failed, no key | both posted | not connected |
| `mapshq-production-box-network-out` | 00:51:00, OK 00:51:47 | SNS mail: both arrived. CommsHQ mail: failed, no key | both posted | not connected |
| `mapshq-production-box-system-status-check` | 00:51:21, OK 00:51:58 | SNS mail: both arrived. CommsHQ mail: failed, no key | both posted | not connected |
| `ts-cloud-mapshq` budget | drill message published to the topic, 01:43:21 | SNS mail arrived. CommsHQ mail: failed, no key | posted | not connected |
| `ts-cloud-mapshq.build-region` budget | drill message published to the topic, 01:43:22 | SNS mail arrived. CommsHQ mail: failed, no key | posted | not connected |
| Host memory (`CheckHostResourcesJob`) | dispatched with `{ memoryPercent: 1 }`, 01:44:05 | CommsHQ mail: failed, no key | posted | not connected |
| Typesense memory (`CheckTypesenseMemoryJob`) | dispatched with `{ budgetBytes: 1 MiB }`, 01:44:05 | CommsHQ mail: failed, no key | posted | not connected |

Both budgets exist as declared: `ts-cloud-mapshq` ($50 a month, 80% actual and 100% forecast) and
`ts-cloud-mapshq.build-region` ($15 a month in us-west-2, 50% and 100% actual). Both are filtered to
`Project=mapshq` and notify the alarm topic.

After CommsHQ and BugHQ were connected (`buddy hq:connect commshq bughq --env production`,
57373d8), `mapshq-production-box-cpu` was forced again at 03:13:37 and was OK again at 03:14:23, and the other three alarms after it.
All four paths delivered:

| Alarm | Forced | Mail | Discord | BugHQ |
|---|---|---|---|---|
| `mapshq-production-box-cpu` | 03:13:37, OK 03:14:23 | SNS mail: ALARM and OK. CommsHQ mail: `[MapsHQ ALERT]` and `[MapsHQ RESOLVED]` from no-reply@mapshq.org, in the inbox | posted | `InfrastructureAlertError: mapshq-production-box-cpu…` at 03:13:39 |
| `mapshq-production-box-instance-status-check` | 03:14:58 | SNS mail and CommsHQ `[MapsHQ ALERT]` mail arrived | posted | reported |
| `mapshq-production-box-network-out` | 03:15:04 | SNS mail and CommsHQ mail arrived | posted | reported |
| `mapshq-production-box-system-status-check` | 03:15:09 | SNS mail and CommsHQ mail arrived | posted | reported |

The other alarms, budgets and checks share this code path from the topic or the job onward
(`raiseAlert`), so their CommsHQ mail and BugHQ reports go the same way.
