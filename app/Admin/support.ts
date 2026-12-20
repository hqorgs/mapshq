/**
 * Support actions (#127). Each needs a reason, written for other staff, and
 * files an audit entry staff see on the account page (`support.*` rows whose
 * subject is the team). They are not filed under the team's own `team_id`:
 * the customer's audit log is theirs, and a support note is ours. Where the
 * customer should see the effect, the usual entry is filed as well (a revoked
 * key appears in their log as revoked).
 *
 * - A quota grant applies on the next request and lapses on its date
 *   (app/Billing/entitlements.ts reads active grants on every call).
 * - Suspending goes through the same check every key passes on `/v1`
 *   (app/Support/suspension.ts), so it takes effect within the key-cache TTL.
 * - Extending a trial moves the Stripe subscription's trial end; the
 *   subscription webhook keeps the local row in step, and it is updated here
 *   too so the account page shows it at once.
 */

import { revokeApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { dispatch } from '@stacksjs/events'
import { logActivity } from '@stacksjs/orm'
import { invalidateEntitlements, manageSubscription } from '@stacksjs/payments'
import type { BillingMeter } from '../Billing/entitlements'
import { clearUsageCache } from '../Billing/usage'
import QuotaGrant from '../Models/QuotaGrant'
import { auditKey } from '../Support/audit'
import { reinstateTeam, suspendTeam, teamSuspension } from '../Support/suspension'
import { notifyReplicas } from '../Support/replicaCache'

/** The longest a single grant may run. */
export const MAX_GRANT_DAYS = 90
/** The furthest ahead a trial may be moved, from today. */
export const MAX_TRIAL_DAYS = 90

export interface Staff {
  id: number
}

/** The reason every support action carries, trimmed; 422 without a usable one. */
export function requireReason(raw: unknown): string {
  const reason = typeof raw === 'string' ? raw.trim() : ''
  if (reason.length < 3)
    throw new HttpError(422, 'Give a reason other staff will understand.')
  if (reason.length > 500)
    throw new HttpError(422, 'A reason is at most 500 characters.')
  return reason
}

/** The team, or 404. */
export async function requireTeam(teamId: number): Promise<{ id: number, name: string }> {
  const team = Number.isInteger(teamId) && teamId > 0
    ? await db.selectFrom('teams').select(['id', 'name']).where('id', '=', teamId).executeTakeFirst() as { id: number, name: string } | undefined
    : undefined
  if (!team)
    throw new HttpError(404, 'No such account.')
  return { id: Number(team.id), name: team.name }
}

/**
 * File a `support.*` audit entry about a team, or, given a subject, about
 * another row staff manage. `null` files it about no row: a flag rollout has
 * no id, and `activities.subject_id` is an integer, so a flag's name there was
 * refused on PostgreSQL and the entry dropped. Its properties name what it was about.
 */
export async function recordSupport(staff: Staff, type: string, teamId: number | null, description: string, reason: string, properties: Record<string, unknown> = {}, subject?: { type: string, id: number } | null): Promise<void> {
  await logActivity({
    type: `support.${type}`,
    description,
    subject: subject === null ? undefined : subject ?? { type: 'Team', id: teamId },
    teamId: null,
    // The request's user is filed as the actor too; `staff` keeps it when there is no request (a console command).
    properties: { reason, staff: staff.id, ...properties },
  })
}

/** A future date no later than `maxDays` from `now`, or 422. */
export function futureDate(raw: unknown, maxDays: number, what: string, now: Date): Date {
  const date = new Date(typeof raw === 'string' || typeof raw === 'number' ? raw : Number.NaN)
  if (Number.isNaN(date.getTime()))
    throw new HttpError(422, `${what} needs a date.`)
  if (date.getTime() <= now.getTime())
    throw new HttpError(422, `${what} must be in the future.`)
  if (date.getTime() > now.getTime() + maxDays * 86_400_000)
    throw new HttpError(422, `${what} is at most ${maxDays} days ahead.`)
  return date
}

export interface GrantInput {
  meter: unknown
  amount: unknown
  expiresAt: unknown
  reason: unknown
}

/** Add units to a team's allowance until a date. */
export async function grantQuota(staff: Staff, teamId: number, input: GrantInput, now: Date = new Date()): Promise<{ id: number, meter: BillingMeter, amount: number, expiresAt: string }> {
  const reason = requireReason(input.reason)
  await requireTeam(teamId)
  const meter = input.meter
  if (meter !== 'sessions' && meter !== 'requests')
    throw new HttpError(422, 'meter is "sessions" or "requests".')
  const amount = Number(input.amount)
  if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000)
    throw new HttpError(422, 'amount is a whole number of units, from 1.')
  const expiresAt = futureDate(input.expiresAt, MAX_GRANT_DAYS, 'A grant', now)

  const grant = await QuotaGrant.forceCreate({ teamId, meter, amount, reason, grantedBy: staff.id, expiresAt: expiresAt.toISOString() }) as { id: number }
  // `entitlementsFor` keeps a team's grants as long as its entitlements.
  invalidateEntitlements({ type: 'team', id: teamId })
  void notifyReplicas({ teamIds: [teamId] })
  clearUsageCache()
  await recordSupport(staff, 'quota_granted', teamId, `Granted ${amount.toLocaleString('en-US')} extra ${meter} until ${expiresAt.toISOString().slice(0, 10)}`, reason, { grant: Number(grant.id), meter, amount, expiresAt: expiresAt.toISOString() })
  return { id: Number(grant.id), meter, amount, expiresAt: expiresAt.toISOString() }
}

/** End a grant before its date. */
export async function revokeGrant(staff: Staff, teamId: number, grantId: number, rawReason: unknown, now: Date = new Date()): Promise<void> {
  const reason = requireReason(rawReason)
  const grant = await db.selectFrom('quota_grants').selectAll().where('id', '=', grantId).where('team_id', '=', teamId).executeTakeFirst() as Record<string, any> | undefined
  if (!grant)
    throw new HttpError(404, 'No such grant on this account.')
  if (grant.revoked_at)
    return
  await QuotaGrant.forceUpdate(grantId, { revokedAt: now.toISOString(), revokedBy: staff.id })
  invalidateEntitlements({ type: 'team', id: teamId })
  void notifyReplicas({ teamIds: [teamId] })
  clearUsageCache()
  await recordSupport(staff, 'quota_revoked', teamId, `Ended the grant of ${Number(grant.amount).toLocaleString('en-US')} ${grant.meter} early`, reason, { grant: grantId })
}

/** Refuse every `/v1` request of the team's keys, showing callers `publicReason`. */
export async function suspendAccount(staff: Staff, teamId: number, input: { reason: unknown, publicReason?: unknown }): Promise<void> {
  const reason = requireReason(input.reason)
  await requireTeam(teamId)
  const shown = typeof input.publicReason === 'string' && input.publicReason.trim()
    ? input.publicReason.trim()
    : `This account's API access is suspended. Contact ${config.mapshq.support.email} for help.`
  if (shown.length > 255)
    throw new HttpError(422, 'The message shown to API callers is at most 255 characters.')
  await suspendTeam(teamId, shown)
  await recordSupport(staff, 'suspended', teamId, 'Suspended API access', reason, { shown })
}

/** Lift a suspension. */
export async function unsuspendAccount(staff: Staff, teamId: number, rawReason: unknown): Promise<void> {
  const reason = requireReason(rawReason)
  await requireTeam(teamId)
  if (!await teamSuspension(teamId))
    throw new HttpError(409, 'This account is not suspended.')
  await reinstateTeam(teamId)
  await recordSupport(staff, 'unsuspended', teamId, 'Restored API access', reason)
}

/** Move the trial end of the team's subscription. */
export async function extendTrial(staff: Staff, teamId: number, input: { until: unknown, reason: unknown }, now: Date = new Date()): Promise<{ trialEndsAt: string }> {
  const reason = requireReason(input.reason)
  await requireTeam(teamId)
  const until = futureDate(input.until, MAX_TRIAL_DAYS, 'A trial', now)
  const row = await db.selectFrom('subscriptions').select(['id', 'provider_id', 'provider_status', 'trial_ends_at']).where('owner_type', '=', 'team').where('owner_id', '=', String(teamId)).where('provider_status', 'in', ['trialing', 'active', 'past_due']).orderBy('id', 'desc').executeTakeFirst() as { id: number, provider_id: string, provider_status: string, trial_ends_at: string | null } | undefined
  if (!row?.provider_id)
    throw new HttpError(409, 'This account has no subscription to extend a trial on.')
  if (row.provider_status !== 'trialing')
    throw new HttpError(409, `The subscription is ${row.provider_status}, not on a trial.`)
  await manageSubscription.extendTrial(String(row.provider_id), until)
  await db.updateTable('subscriptions').set({ trial_ends_at: until.toISOString() } as never).where('id', '=', Number(row.id)).execute()
  await recordSupport(staff, 'trial_extended', teamId, `Extended the trial to ${until.toISOString().slice(0, 10)}`, reason, { from: row.trial_ends_at, to: until.toISOString() })
  return { trialEndsAt: until.toISOString() }
}

/** Revoke one of the team's keys, at the customer's request. */
export async function revokeCustomerKey(staff: Staff, teamId: number, keyUuid: string, rawReason: unknown): Promise<void> {
  const reason = requireReason(rawReason)
  await requireTeam(teamId)
  const key = await db.selectFrom('api_keys').select(['id', 'uuid', 'name', 'kind', 'hint', 'owner_type', 'owner_id', 'revoked_at']).where('uuid', '=', keyUuid).where('owner_type', '=', 'Project').executeTakeFirst() as Record<string, any> | undefined
  const project = key ? await db.selectFrom('projects').select(['id', 'uuid', 'team_id']).where('id', '=', Number(key.owner_id)).executeTakeFirst() as Record<string, any> | undefined : undefined
  if (!key || !project || Number(project.team_id) !== teamId)
    throw new HttpError(404, 'No such key on this account.')
  if (key.revoked_at)
    return
  await revokeApiKey(Number(key.id))
  const record = { id: Number(key.id), uuid: key.uuid, name: key.name, kind: key.kind, hint: key.hint }
  // In the customer's own log, as when they revoke it themselves.
  await auditKey('revoked', project as { id: unknown, uuid: unknown, team_id: unknown }, record, { properties: { by: 'support' } })
  dispatch('key:revoked', { teamId, projectId: Number(project.id), project: String(project.uuid), key: key.uuid, name: key.name, kind: key.kind, hint: String(key.hint) })
  await recordSupport(staff, 'key_revoked', teamId, `Revoked the key ${key.name} (${key.hint}) at the customer's request`, reason, { key: key.uuid })
}
