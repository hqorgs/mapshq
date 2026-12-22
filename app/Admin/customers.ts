/**
 * Customer lookup for support (#127): find an account, see its plan, members,
 * keys, usage and support history, and list the accounts that need attention.
 *
 * Staff see account data through these reads only; there is no impersonation.
 * Nothing here returns a secret: keys are shown by name, kind and the hint the
 * customer's own dashboard shows (`mapshq_sk_AbCd…wxyz`), never the key, its
 * hash or anything that recovers it. A full key pasted into the search is
 * hashed and compared, then forgotten.
 */

import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { createHqClient } from '@stacksjs/hq'
import { hashApiKey } from '@stacksjs/security'
import type { BillingMeter } from '../Billing/entitlements'
import type { RequestStatsReport } from '../Billing/request-stats'
import { activeGrants, entitlementsFor } from '../Billing/entitlements'
import { requestStatsReport } from '../Billing/request-stats'
import { usageReport } from '../Billing/usage'
import { ENDPOINT_METERS } from '../Models/UsageDaily'
import { teamSuspension } from '../Support/suspension'
import type { ActivityRow, SupportEntry } from './activity'
import type { TeamFlag } from './flags'
import { json, supportEntries, userNames } from './activity'
import { teamFlags } from './flags'
import { dbTime } from '../Support/dbValues'

export type CustomerMatch = 'team' | 'member' | 'key' | 'project' | 'request'

export interface CustomerHit {
  teamId: number
  uuid: string | null
  name: string
  /** What the query matched. */
  matched: CustomerMatch
  /** The matching thing, as staff would recognise it: an email, a key hint, a project name. */
  detail: string
}

/** Hits returned per search. */
const SEARCH_LIMIT = 25
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function keyPrefixes(): string[] {
  const prefixes = (config.auth as { apiKeys?: { prefixes?: Record<string, string> } }).apiKeys?.prefixes ?? {}
  return Object.values(prefixes).filter(Boolean)
}

/**
 * A `LIKE` pattern that finds `text` anywhere. The query builder has no
 * `ESCAPE` clause, so `_` and `%` typed by staff stay wildcards: a search that
 * finds a little more, never less. Searches use `whereLike`, which ignores
 * case on every database: PostgreSQL's own `LIKE` does not, so "acme geo"
 * found no "Acme Geo" there.
 */
function contains(text: string): string {
  return `%${text}%`
}

interface TeamRow { id: number, uuid: string | null, name: string }

async function teamsById(ids: number[]): Promise<Map<number, TeamRow>> {
  if (ids.length === 0)
    return new Map()
  const rows = await db.selectFrom('teams').select(['id', 'uuid', 'name']).where('id', 'in', [...new Set(ids)]).execute() as TeamRow[]
  return new Map(rows.map(r => [Number(r.id), { ...r, id: Number(r.id) }]))
}

/** Keys matching what a customer pasted: the whole key, its hint, or its first characters. */
async function keyHits(q: string): Promise<CustomerHit[]> {
  const prefix = keyPrefixes().find(p => q.startsWith(p))
  if (!prefix)
    return []
  const secret = q.slice(prefix.length)
  let query = db.selectFrom('api_keys').select(['owner_type', 'owner_id', 'name', 'hint'])
  if (q.includes('…'))
    query = query.where('hint', '=', q)
  else if (secret.length >= 32)
    query = query.where('key_hash', '=', hashApiKey(q))
  else if (secret.length >= 4)
    // The hint keeps the first four characters after the prefix: a range on
    // it is an exact prefix match, which LIKE without ESCAPE cannot give with
    // the underscores every key prefix has.
    query = query.where('hint', '>=', prefix + secret.slice(0, 4)).where('hint', '<', `${prefix}${secret.slice(0, 4)}\uFFFF`)
  else
    return []
  const keys = await query.limit(SEARCH_LIMIT).execute() as Array<{ owner_type: string, owner_id: string | number, name: string, hint: string }>
  const projectIds = keys.filter(k => k.owner_type === 'Project').map(k => Number(k.owner_id))
  if (projectIds.length === 0)
    return []
  const projects = await db.selectFrom('projects').select(['id', 'team_id', 'name']).where('id', 'in', projectIds).execute() as Array<{ id: number, team_id: number, name: string }>
  const teamOf = new Map(projects.map(p => [Number(p.id), Number(p.team_id)]))
  const teams = await teamsById([...teamOf.values()])
  return keys.flatMap((k) => {
    const team = teams.get(teamOf.get(Number(k.owner_id)) ?? 0)
    return team ? [{ teamId: team.id, uuid: team.uuid, name: team.name, matched: 'key' as const, detail: `${k.name} (${k.hint})` }] : []
  })
}

/** The account a request id belongs to, from the audit trail, which records the id of every change. */
async function requestHits(q: string): Promise<CustomerHit[]> {
  const rows = await db.selectFrom('activities').select(['team_id', 'subject_type', 'subject_id', 'type']).where('request_id', '=', q).limit(SEARCH_LIMIT).execute() as Array<{ team_id: number | null, subject_type: string | null, subject_id: number | null, type: string }>
  const owner = (r: typeof rows[number]) => r.team_id ? Number(r.team_id) : r.subject_type === 'Team' && r.subject_id ? Number(r.subject_id) : 0
  const teams = await teamsById(rows.map(owner).filter(Boolean))
  return rows.flatMap((r) => {
    const team = teams.get(owner(r))
    return team ? [{ teamId: team.id, uuid: team.uuid, name: team.name, matched: 'request' as const, detail: r.type }] : []
  })
}

/** What a request id can look like: the router's UUIDs and a client's own well-formed `X-Request-Id`. */
const REQUEST_ID = /^[\w.:-]{8,128}$/
/** A request line's message names its account (app/Support/requestLog.ts `requestLogMessage`). */
const REQUEST_LINE = /^[A-Z]+ (\/v1\/\S*) (\d{3}) in [\d.]+ ms \(team (\d+), key \d+\)$/

/**
 * The account a `/v1` request id belongs to, from its line in LogHQ's request
 * logs (#102), whose message names the team. Only answers that were logged
 * have a line: every error and slow answer, a sample of the rest. Nothing
 * when LogHQ is not connected (`LOGHQ_READ_KEY`, `LOGHQ_PROJECT_ID`) or does
 * not answer in time: a reader never throws into the page.
 */
async function loggedRequestHits(q: string): Promise<CustomerHit[]> {
  const loghq = config.services.loghq as { url?: string, readKey?: string, project?: string } | undefined
  if (!loghq?.url || !loghq.readKey || !loghq.project || !REQUEST_ID.test(q))
    return []
  const client = hqClient({ loghq: { url: loghq.url, readKey: loghq.readKey, project: loghq.project } })
  const page = await client.logs.list({ request: q, channel: 'mapshq', limit: 5 })
  if (!page.ok)
    return []
  const found = page.data.logs.flatMap((entry) => {
    const line = REQUEST_LINE.exec(entry.message)
    return line && entry.requestId === q ? [{ teamId: Number(line[3]), detail: `${line[1]} ${line[2]}` }] : []
  })
  const teams = await teamsById(found.map(f => f.teamId))
  return found.flatMap((f) => {
    const team = teams.get(f.teamId)
    return team ? [{ teamId: team.id, uuid: team.uuid, name: team.name, matched: 'request' as const, detail: f.detail }] : []
  })
}

async function projectHits(q: string): Promise<CustomerHit[]> {
  const byUuid = UUID.test(q)
  if (!byUuid && !/^\d+$/.test(q))
    return []
  const rows = await db.selectFrom('projects').select(['team_id', 'name', 'uuid']).where(byUuid ? 'uuid' : 'id', '=', byUuid ? q : Number(q)).execute() as Array<{ team_id: number, name: string, uuid: string }>
  const teams = await teamsById(rows.map(r => Number(r.team_id)))
  return rows.flatMap((r) => {
    const team = teams.get(Number(r.team_id))
    return team ? [{ teamId: team.id, uuid: team.uuid, name: team.name, matched: 'project' as const, detail: r.name }] : []
  })
}

async function memberHits(q: string): Promise<CustomerHit[]> {
  if (q.length < 3)
    return []
  const users = await db.selectFrom('users').select(['id', 'email']).whereLike('email', contains(q)).limit(SEARCH_LIMIT).execute() as Array<{ id: number, email: string }>
  if (users.length === 0)
    return []
  const emailOf = new Map(users.map(u => [Number(u.id), u.email]))
  const memberships = await db.selectFrom('team_members').select(['team_id', 'user_id']).where('user_id', 'in', [...emailOf.keys()]).execute() as Array<{ team_id: number, user_id: number }>
  const teams = await teamsById(memberships.map(m => Number(m.team_id)))
  return memberships.flatMap((m) => {
    const team = teams.get(Number(m.team_id))
    return team ? [{ teamId: team.id, uuid: team.uuid, name: team.name, matched: 'member' as const, detail: emailOf.get(Number(m.user_id)) ?? '' }] : []
  })
}

async function teamHits(q: string): Promise<CustomerHit[]> {
  let query = db.selectFrom('teams').select(['id', 'uuid', 'name'])
  query = UUID.test(q) ? query.where('uuid', '=', q) : /^\d+$/.test(q) ? query.where('id', '=', Number(q)) : query.whereLike('name', contains(q))
  const rows = await query.orderBy('name').limit(SEARCH_LIMIT).execute() as TeamRow[]
  return rows.map(r => ({ teamId: Number(r.id), uuid: r.uuid, name: r.name, matched: 'team' as const, detail: r.name }))
}

/**
 * Accounts matching a team name, a member's email, an API key (whole, hint or
 * first characters), a project id or uuid, or a request id: of an account
 * change, from the audit trail, or of a logged `/v1` answer, from LogHQ's
 * request logs (#102).
 */
export async function searchCustomers(raw: string): Promise<CustomerHit[]> {
  const q = raw.trim()
  if (!q)
    return []
  const groups = await Promise.all([keyHits(q), UUID.test(q) ? requestHits(q) : [], loggedRequestHits(q), projectHits(q), memberHits(q), teamHits(q)])
  const seen = new Set<string>()
  const out: CustomerHit[] = []
  for (const hit of groups.flat()) {
    const key = `${hit.teamId}|${hit.matched}|${hit.detail}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push(hit)
    }
  }
  return out.slice(0, SEARCH_LIMIT)
}

export interface CustomerKey {
  id: string | null
  name: string
  kind: string
  /** What the customer's dashboard shows; never the key. */
  hint: string
  scopes: string[]
  lastUsedAt: string | null
  expiresAt: string | null
  revokedAt: string | null
  suspendedAt: string | null
}

export interface QuotaGrantView {
  id: number
  meter: BillingMeter
  amount: number
  reason: string
  grantedBy: { id: number, name: string | null }
  createdAt: string | null
  expiresAt: string | null
  revokedAt: string | null
  active: boolean
}

export interface CustomerAccount {
  team: { id: number, uuid: string | null, name: string, createdAt: string | null, requireTwoFactor: boolean, termsAcceptedAt: string | null, suspension: { since: string, reason: string } | null }
  /** `undeliverable`: mail to the address stopped, and why (#104); null while it arrives. */
  members: Array<{ id: number, name: string | null, email: string, role: string, status: string, undeliverable: { since: string | null, reason: string } | null }>
  billing: {
    plan: string
    status: string
    subscription: { id: string, pricingKey: string | null, status: string, trialEndsAt: string | null, endsAt: string | null } | null
    allowance: Record<BillingMeter, number | null>
    granted: Record<BillingMeter, number>
  }
  /** Exactly what the customer's overview shows (#121). */
  usage: Awaited<ReturnType<typeof usageReport>>
  grants: QuotaGrantView[]
  projects: Array<{ id: string | null, name: string, archivedAt: string | null, keys: CustomerKey[] }>
  abuse: Array<{ keyId: number, windowStart: string | null, requests: number, score: number, action: string | null }>
  support: SupportEntry[]
  /** Every feature flag's value for the team, and which ones staff decided (#127). */
  flags: TeamFlag[]
  /** One of our own apps (the `internal-account` flag, #113): never capped or invoiced. */
  internal: boolean
  /** LogHQ and BugHQ, where this account's request logs and errors are; null when not configured. */
  links: { logs: string | null, errors: string | null, stripe: string | null }
  /** What this account's requests and pages failed on lately (#100); null when BugHQ is not connected or does not answer. */
  errors: CustomerError[] | null
}

/** An issue in BugHQ with events tagged `team:<id>`. */
export interface CustomerError {
  id: string
  title: string
  culprit: string | null
  status: string
  /** Events of the issue in all, other accounts' included. */
  count: number
  lastSeen: string | null
  url: string
}

/** Days of errors the account page lists, and at most how many issues. */
export const ERROR_DAYS = 30
const ERROR_LIMIT = 10

/** The HQ services' reader, given a moment to answer; a reader never throws into the page. */
function hqClient(services: NonNullable<Parameters<typeof createHqClient>[0]>['services']): ReturnType<typeof createHqClient> {
  const allowPrivateHosts = ['local', 'development', 'test', 'testing'].includes(String(config.app.env || ''))
  return createHqClient({ services, timeoutMs: 3000, allowPrivateHosts })
}

/** The account's recent errors, by the `team` tag its reports carry (app/Support/mapsKeyContext.ts). */
export async function customerErrors(teamId: number): Promise<CustomerError[] | null> {
  const bughq = config.services.bughq as { url?: string, readKey?: string, project?: string } | undefined
  if (!bughq?.url || !bughq.readKey || !bughq.project)
    return null
  const { url, readKey, project } = bughq
  const issues = await hqClient({ bughq: { url, readKey, project } }).issues.list({ tag: `team:${teamId}`, since: `${ERROR_DAYS}d`, limit: ERROR_LIMIT })
  if (!issues.ok)
    return null
  return issues.data.slice(0, ERROR_LIMIT).map(issue => ({
    id: String(issue.id),
    title: issue.title,
    culprit: issue.culprit,
    status: issue.status,
    count: issue.count,
    lastSeen: issue.lastSeen,
    url: `${url.replace(/\/+$/, '')}/issue/${encodeURIComponent(String(issue.id))}`,
  }))
}

/** The account's request lines in LogHQ: their message names the team (app/Support/requestLog.ts). */
function customerLogsUrl(teamId: number): string | null {
  const loghq = config.services.loghq as { url?: string, project?: string } | undefined
  if (!loghq?.url)
    return null
  const query = new URLSearchParams({ ...(loghq.project ? { project: loghq.project } : {}), q: `(team ${teamId},` })
  return `${loghq.url.replace(/\/+$/, '')}/dashboard?${query}`
}

/** Every quota grant of a team, newest first, marked active or not. */
export async function quotaGrants(teamId: number, at: Date = new Date()): Promise<QuotaGrantView[]> {
  const rows = await db.selectFrom('quota_grants').selectAll().where('team_id', '=', teamId).orderBy('id', 'desc').execute() as Array<Record<string, any>>
  const names = await userNames(rows.map(r => Number(r.granted_by)))
  return rows.map((r) => {
    const expiresAt = dbTime(r.expires_at)
    return {
      id: Number(r.id),
      meter: r.meter as BillingMeter,
      amount: Number(r.amount),
      reason: String(r.reason),
      grantedBy: { id: Number(r.granted_by), name: names.get(Number(r.granted_by)) ?? null },
      createdAt: dbTime(r.created_at),
      expiresAt,
      revokedAt: dbTime(r.revoked_at),
      active: !r.revoked_at && expiresAt !== null && new Date(expiresAt).getTime() > at.getTime(),
    }
  })
}

/** Support actions taken on a team, newest first (app/Admin/support.ts writes them). */
export async function supportLog(teamId: number, limit = 50): Promise<SupportEntry[]> {
  return supportEntries(await db.selectFrom('activities')
    .select(['id', 'type', 'description', 'user_id', 'properties', 'created_at'])
    .where('subject_type', '=', 'Team')
    .where('subject_id', '=', teamId)
    .where('type', 'like', 'support.%')
    .orderBy('id', 'desc')
    .limit(limit)
    .execute() as ActivityRow[])
}

/** One account as support sees it, or null when there is no such team. */
export async function customerAccount(teamId: number): Promise<CustomerAccount | null> {
  const team = await db.selectFrom('teams').selectAll().where('id', '=', teamId).executeTakeFirst() as Record<string, any> | undefined
  if (!team)
    return null

  const [members, granted, usage, grants, projects, abuse, support, suspension, flags, errors] = await Promise.all([
    db.selectFrom('team_members').select(['user_id', 'role', 'status']).where('team_id', '=', teamId).orderBy('id').execute(),
    entitlementsFor(teamId),
    usageReport(teamId),
    quotaGrants(teamId),
    db.selectFrom('projects').select(['id', 'uuid', 'name', 'archived_at']).where('team_id', '=', teamId).orderBy('name').execute(),
    db.selectFrom('abuse_signals').select(['api_key_id', 'window_start', 'requests', 'score', 'action']).where('team_id', '=', teamId).orderBy('id', 'desc').limit(20).execute(),
    supportLog(teamId),
    teamSuspension(teamId),
    teamFlags(teamId),
    customerErrors(teamId),
  ])

  const users = members.length
    ? await db.selectFrom('users').select(['id', 'name', 'email', 'email_undeliverable_at', 'email_undeliverable_reason']).where('id', 'in', members.map(m => Number(m.user_id))).execute() as Array<{ id: number, name: string | null, email: string, email_undeliverable_at: string | null, email_undeliverable_reason: string | null }>
    : []
  const userById = new Map(users.map(u => [Number(u.id), u]))

  const keys = projects.length
    ? await db.selectFrom('api_keys')
      .select(['uuid', 'owner_id', 'name', 'kind', 'hint', 'scopes', 'last_used_at', 'expires_at', 'revoked_at', 'suspended_at'])
      .where('owner_type', '=', 'Project')
      .where('owner_id', 'in', projects.map(p => String(p.id)))
      .orderBy('id')
      .execute() as Array<Record<string, any>>
    : []

  const subscription = granted.subscriptionId === null
    ? null
    : await db.selectFrom('subscriptions').select(['provider_id', 'plan', 'provider_status', 'trial_ends_at', 'ends_at']).where('id', '=', granted.subscriptionId).executeTakeFirst() as Record<string, any> | undefined

  return {
    team: {
      id: Number(team.id),
      uuid: team.uuid ?? null,
      name: String(team.name),
      createdAt: dbTime(team.created_at),
      requireTwoFactor: Boolean(Number(team.require_two_factor ?? 0)),
      termsAcceptedAt: dbTime(team.terms_accepted_at),
      suspension: suspension ? { since: suspension.since.toISOString(), reason: suspension.reason } : null,
    },
    members: members.map((m) => {
      const user = userById.get(Number(m.user_id))
      const undeliverable = user?.email_undeliverable_reason ? { since: dbTime(user.email_undeliverable_at), reason: user.email_undeliverable_reason } : null
      return { id: Number(m.user_id), name: user?.name ?? null, email: user?.email ?? '', role: m.role, status: m.status, undeliverable }
    }),
    billing: {
      plan: granted.plan,
      status: granted.status,
      subscription: subscription?.provider_id
        ? { id: String(subscription.provider_id), pricingKey: subscription.plan ?? null, status: String(subscription.provider_status), trialEndsAt: dbTime(subscription.trial_ends_at), endsAt: dbTime(subscription.ends_at) }
        : null,
      allowance: granted.allowance,
      granted: granted.granted,
    },
    usage,
    grants,
    projects: projects.map(p => ({
      id: p.uuid,
      name: p.name,
      archivedAt: dbTime(p.archived_at),
      keys: keys.filter(k => Number(k.owner_id) === Number(p.id)).map(k => ({
        id: k.uuid ?? null,
        name: String(k.name),
        kind: String(k.kind),
        hint: String(k.hint ?? ''),
        scopes: json<string[]>(k.scopes, []),
        lastUsedAt: dbTime(k.last_used_at),
        expiresAt: dbTime(k.expires_at),
        revokedAt: dbTime(k.revoked_at),
        suspendedAt: dbTime(k.suspended_at),
      })),
    })),
    abuse: abuse.map(a => ({ keyId: Number(a.api_key_id), windowStart: dbTime(a.window_start), requests: Number(a.requests), score: Number(a.score), action: a.action })),
    support,
    flags,
    internal: granted.internal,
    errors,
    links: {
      logs: customerLogsUrl(Number(team.id)),
      errors: config.services.bughq?.url ?? null,
      stripe: subscription?.provider_id ? `https://dashboard.stripe.com/subscriptions/${encodeURIComponent(String(subscription.provider_id))}` : null,
    },
  }
}

export interface CustomerUsage {
  from: string
  to: string
  /** Units per day and endpoint meter, oldest first; days without traffic are 0. */
  days: Array<{ day: string } & Record<string, number | string>>
  meters: readonly string[]
  /** Units per key over the window, busiest first. */
  keys: Array<{ id: string | null, name: string, hint: string, total: number, byMeter: Record<string, number> }>
  /** Usage that came from the dashboard playground rather than the customer's own calls. */
  playground: number
  /**
   * Every answer the account's keys got over the window (#121): error rate,
   * median latency, the status-code mix and the callers' countries, the same
   * numbers the customer's overview shows.
   */
  answers: RequestStatsReport
}

/**
 * A team's traffic over the last `days` days, by day, endpoint and key, from
 * the daily meter rows (#75), which trail live traffic by up to the meter's
 * flush interval (`config.mapshq.metering.flushSeconds`), with the answers
 * those calls got (status, country, latency) from `request_stats` (#121).
 * Individual requests are in the request logs (LogHQ, #102).
 */
export async function customerUsage(teamId: number, days = 30, now: Date = new Date()): Promise<CustomerUsage> {
  const span = Math.min(Math.max(Math.trunc(days) || 30, 1), 366)
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const start = new Date(end.getTime() - (span - 1) * 86_400_000)
  const from = start.toISOString().slice(0, 10)
  const to = end.toISOString().slice(0, 10)
  const [rows, answers] = await Promise.all([
    db.selectFrom('usage_daily').selectAll().where('team_id', '=', teamId).where('day', '>=', from).where('day', '<=', to).execute() as Promise<Array<Record<string, any>>>,
    requestStatsReport(teamId, { from, to }),
  ])

  const meters = ENDPOINT_METERS
  const byDay = new Map<string, Record<string, number>>()
  for (let t = start.getTime(); t <= end.getTime(); t += 86_400_000)
    byDay.set(new Date(t).toISOString().slice(0, 10), Object.fromEntries(meters.map(m => [m, 0])))

  const byKey = new Map<number, Record<string, number>>()
  let playground = 0
  for (const row of rows) {
    const count = Number(row.count)
    const day = byDay.get(String(row.day).slice(0, 10))
    if (day && row.meter in day)
      day[row.meter] = (day[row.meter] ?? 0) + count
    if (row.source === 'playground')
      playground += count
    const keyId = Number(row.api_key_id)
    const perKey = byKey.get(keyId) ?? {}
    perKey[row.meter] = (perKey[row.meter] ?? 0) + count
    byKey.set(keyId, perKey)
  }

  const keyRows = byKey.size
    ? await db.selectFrom('api_keys').select(['id', 'uuid', 'name', 'hint']).where('id', 'in', [...byKey.keys()]).execute() as Array<{ id: number, uuid: string | null, name: string, hint: string }>
    : []
  const keyInfo = new Map(keyRows.map(k => [Number(k.id), k]))

  return {
    from,
    to,
    meters,
    days: [...byDay].map(([day, counts]) => ({ day, ...counts })),
    keys: [...byKey].map(([id, byMeter]) => {
      const info = keyInfo.get(id)
      return { id: info?.uuid ?? null, name: info?.name ?? 'Deleted key', hint: info?.hint ?? '', total: Object.values(byMeter).reduce((a, b) => a + b, 0), byMeter }
    }).sort((a, b) => b.total - a.total),
    playground,
    answers,
  }
}

export interface AttentionList {
  overQuota: Array<{ teamId: number, name: string, meter: BillingMeter, used: number, limit: number }>
  failedPayment: Array<{ teamId: number, name: string, status: string, subscription: string }>
  suspended: Array<{ teamId: number, name: string, since: string | null, reason: string | null }>
}

/** Subscription states in which Stripe is failing to collect. */
const FAILED_PAYMENT_STATUSES = ['past_due', 'unpaid', 'incomplete']

/** Accounts at or over an allowance this period, failing to pay, or suspended. */
export async function accountsNeedingAttention(now: Date = new Date()): Promise<AttentionList> {
  const month = now.toISOString().slice(0, 7)
  const active = await db.selectFrom('usage_daily').select(['team_id']).where('day', '>=', `${month}-01`).distinct().execute() as Array<{ team_id: number }>
  const overQuota: AttentionList['overQuota'] = []
  for (const { team_id } of active) {
    const report = await usageReport(Number(team_id))
    for (const meter of report.meters) {
      if (meter.limit !== null && meter.used >= meter.limit)
        overQuota.push({ teamId: Number(team_id), name: '', meter: meter.meter, used: meter.used, limit: meter.limit })
    }
  }

  const failing = await db.selectFrom('subscriptions').select(['owner_id', 'provider_id', 'provider_status']).where('owner_type', '=', 'team').where('provider_status', 'in', FAILED_PAYMENT_STATUSES).execute()
  const suspendedRows = await db.selectFrom('teams').select(['id', 'name', 'suspended_at', 'suspension_reason']).whereNotNull('suspended_at').orderBy('suspended_at', 'desc').execute() as Array<{ id: number, name: string, suspended_at: string, suspension_reason: string | null }>

  const names = await teamsById([...overQuota.map(o => o.teamId), ...failing.map(f => Number(f.owner_id))])
  return {
    overQuota: overQuota.map(o => ({ ...o, name: names.get(o.teamId)?.name ?? `Team ${o.teamId}` })).sort((a, b) => b.used / b.limit - a.used / a.limit),
    failedPayment: failing.map(f => ({ teamId: Number(f.owner_id), name: names.get(Number(f.owner_id))?.name ?? `Team ${f.owner_id}`, status: f.provider_status, subscription: String(f.provider_id) })),
    suspended: suspendedRows.map(t => ({ teamId: Number(t.id), name: t.name, since: dbTime(t.suspended_at), reason: t.suspension_reason })),
  }
}

export { activeGrants }
export type { SupportEntry }
