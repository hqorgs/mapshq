/**
 * Usage notices (#81): email a team's owner and billing members when a
 * billing meter crosses `quota.noticeThresholds` percent of its monthly
 * allowance (80% and 100% by default), once per threshold per period.
 *
 * A scan reads every team's stored monthly totals (`usage_counters`, at most
 * one flush interval behind) and, per meter, the thresholds now crossed that
 * have no notice yet. Only the highest of those is mailed, so a team that
 * went from 70% to 100% between two scans gets the 100% notice alone; the
 * lower ones are recorded as covered. A notice row is claimed (unique per
 * team, meter, period and threshold) before the mail goes out, so concurrent
 * scans cannot both send it; if no recipient can be mailed the claim is
 * released for the next scan to retry.
 *
 * Meters with an unlimited allowance get no notice, and internal keys never
 * count toward a total in the first place (#75). The last threshold (the
 * allowance itself) is always sent; a team with `usageWarnings` off gets
 * only that one. Each member may turn either notice off for themselves
 * (app/Support/team-notices.ts); owners still get the allowance one.
 */

import type { BillingMeter } from './entitlements'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { dispatchAsync } from '@stacksjs/events'
import { nextPeriodStart, periodFor } from '@stacksjs/hq/meter'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import { isUniqueViolation } from '@stacksjs/orm'
import { pushToDevices, recordAlert } from '../Notifications/pushAlerts'
import { quotaThresholdPush } from '../Notifications/QuotaThreshold'
import { usageThresholdReached } from '../Notifications/UsageThresholdReached'
import { noticeRecipients } from '../Support/team-notices'
import { entitlementsFor } from './entitlements'
import { planOverage } from './policy'
import { BILLING_METERS, usageReport } from './usage'

export interface NoticeSent {
  teamId: number
  meter: BillingMeter
  period: string
  threshold: number
  used: number
  limit: number
  recipients: number
}

/** `quota.noticeThresholds`, whole percentages, ascending, without repeats. */
export function noticeThresholds(): number[] {
  const configured = (config.mapshq.quota.noticeThresholds as number[]).map(Number).filter(n => Number.isFinite(n) && n > 0).map(Math.floor)
  return [...new Set(configured)].sort((a, b) => a - b)
}

/** Email addresses of a team's active members holding one of `roles`, each once. */
export async function teamRecipients(teamId: number, roles: readonly string[]): Promise<Array<{ userId: number, email: string }>> {
  const rows = await db.selectFrom('team_members')
    .innerJoin('users', 'users.id', '=', 'team_members.user_id')
    .select(['users.id as user_id', 'users.email as email'])
    .where('team_members.team_id', '=', teamId)
    .where('team_members.status', '=', 'active')
    .where('team_members.role', 'in', [...roles])
    .execute() as Array<{ user_id: number, email: string | null }>
  const seen = new Set<string>()
  return rows
    .filter(row => row.email && !seen.has(row.email.toLowerCase()) && seen.add(row.email.toLowerCase()))
    .map(row => ({ userId: Number(row.user_id), email: String(row.email) }))
}

/** Claim a notice row; false when another scan already holds it. */
async function claim(row: { teamId: number, meter: BillingMeter, period: string, threshold: number, used: number, mailed: boolean }): Promise<boolean> {
  try {
    const stamp = new Date().toISOString()
    await db.insertInto('usage_notices')
      .values({ team_id: row.teamId, meter: row.meter, period: row.period, threshold: row.threshold, used: row.used, mailed: row.mailed, created_at: stamp, updated_at: stamp } as never)
      .execute()
    return true
  }
  catch (error) {
    if (isUniqueViolation(error))
      return false
    throw error
  }
}

/** Send every notice now due. Returns what was mailed. */
export async function sendUsageNotices(options: { now?: Date } = {}): Promise<NoticeSent[]> {
  const now = options.now ?? new Date()
  const period = periodFor('month', now)
  const thresholds = noticeThresholds()
  if (thresholds.length === 0)
    return []
  const last = thresholds[thresholds.length - 1]!

  const totals = await db.selectFrom('usage_counters').select(['owner', 'meter', 'used'])
    .where('period', '=', period)
    .where('meter', 'in', [...BILLING_METERS])
    .where('used', '>', 0)
    .execute() as Array<{ owner: string, meter: BillingMeter, used: number | string }>
  const done = await db.selectFrom('usage_notices').select(['team_id', 'meter', 'threshold'])
    .where('period', '=', period)
    .execute()
  const noticed = new Set(done.map(d => `${d.team_id}:${d.meter}:${d.threshold}`))

  const entitlementsByTeam = new Map<number, Awaited<ReturnType<typeof entitlementsFor>>>()
  const warningsByTeam = new Map<number, boolean | null>()
  const reportByTeam = new Map<number, Awaited<ReturnType<typeof usageReport>>>()

  const sent: NoticeSent[] = []
  for (const total of totals) {
    const teamId = Number(total.owner)
    if (!Number.isInteger(teamId) || teamId <= 0)
      continue
    // Skip teams/meters where every threshold has already been noticed.
    let anyPending = false
    for (const t of thresholds) {
      if (!noticed.has(`${teamId}:${total.meter}:${t}`)) {
        anyPending = true
        break
      }
    }
    if (!anyPending)
      continue
    const used = Number(total.used)
    let granted = entitlementsByTeam.get(teamId)
    if (!granted) {
      granted = await entitlementsFor(teamId)
      entitlementsByTeam.set(teamId, granted)
    }
    const limit = granted.allowance[total.meter]
    if (limit === null || limit <= 0)
      continue
    const crossed = thresholds.filter(t => used * 100 >= limit * t && !noticed.has(`${teamId}:${total.meter}:${t}`))
    if (crossed.length === 0)
      continue

    let warnings = warningsByTeam.get(teamId)
    if (warnings === undefined) {
      const team = await db.selectFrom('teams').select(['usage_warnings']).where('id', '=', teamId).executeTakeFirst() as { usage_warnings: unknown } | undefined
      warnings = team
        ? (team.usage_warnings === null || team.usage_warnings === undefined || team.usage_warnings === true || Number(team.usage_warnings) === 1)
        : null
      warningsByTeam.set(teamId, warnings)
    }
    if (warnings === null)
      continue
    const highest = crossed[crossed.length - 1]!
    // With warnings off, a crossed early threshold is recorded unmailed so it never fires later.
    const mailedThreshold = warnings || highest === last ? highest : null

    // Claim the mailed threshold FIRST so two concurrent scans cannot split
    // [80, 100] and drop the 100% notice and quota:exceeded webhook.
    let mine = false
    if (mailedThreshold !== null) {
      mine = await claim({ teamId, meter: total.meter, period, threshold: mailedThreshold, used, mailed: true })
    }
    for (const threshold of crossed) {
      if (threshold !== mailedThreshold)
        await claim({ teamId, meter: total.meter, period, threshold, used, mailed: false })
    }
    if (mailedThreshold === null || !mine)
      continue

    // The allowance itself is `usage_limit`, which owners get whatever they chose.
    const recipients = await noticeRecipients(teamId, mailedThreshold === last ? 'usage_limit' : 'usage_warning')
    let report = reportByTeam.get(teamId)
    if (!report) {
      report = await usageReport(teamId, { now })
      reportByTeam.set(teamId, report)
    }
    const meter = report.meters.find(m => m.meter === total.meter)!
    const facts = {
      plan: granted.plan,
      meter: total.meter,
      threshold: mailedThreshold,
      used,
      limit,
      resetAt: nextPeriodStart('month', now)!,
      overage: granted.overage,
      overageCentsPerUnit: granted.overage ? planOverage(granted.plan, total.meter)?.centsPerUnit ?? null : null,
      projectedOverage: meter.projectedOverage,
    }
    const payload = usageThresholdReached(facts)
    let delivered = 0
    for (const recipient of recipients) {
      // Recipients are already filtered by their notification settings (#125).
      const results = await notify({ userId: recipient.userId, email: recipient.email }, payload, ['email'], { ignorePreferences: true })
      if (results.some(r => r.success))
        delivered++
      else
        log.warn(`[usage-notices] mail to a member of team ${teamId} failed: ${results.map(r => r.error?.message).filter(Boolean).join('; ')}`)
    }
    const where = (q: any) => q.where('team_id', '=', teamId).where('meter', '=', total.meter).where('period', '=', period).where('threshold', '=', mailedThreshold)
    if (recipients.length > 0 && delivered === 0) {
      // Nobody was reached: give the claim back so the next scan tries again.
      await where(db.deleteFrom('usage_notices')).execute()
      continue
    }
    await where(db.updateTable('usage_notices').set({ sent_at: now.toISOString(), updated_at: new Date().toISOString() } as never)).execute()
    // The same members, on their phones (#137), once the notice is settled so a
    // retried scan never rings twice: each device's own switch decides.
    const alert = quotaThresholdPush(facts)
    await recordAlert(recipients.map(r => r.userId), alert, `quota:${teamId}:${total.meter}:${period}:${mailedThreshold}`)
    await pushToDevices(teamId, recipients.map(r => r.userId), 'quota', alert)
    const notice: NoticeSent = { teamId, meter: total.meter, period, threshold: mailedThreshold, used, limit, recipients: delivered }
    sent.push(notice)
    // Customer webhooks (#86) and anything else listening.
    await dispatchAsync('usage:threshold_reached', { teamId, meter: total.meter, period, threshold: mailedThreshold, used, limit })
    // Without overage, the whole allowance used means refusals until the period resets.
    if (!granted.overage && used >= limit)
      await dispatchAsync('quota:exceeded', { teamId, meter: total.meter, period, used, limit, resetAt: nextPeriodStart('month', now)!.toISOString() })
  }
  return sent
}
