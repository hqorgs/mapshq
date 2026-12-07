/**
 * Feature flags in the admin area (#127), over Stacks feature flags.
 *
 * Every flag is defined in app/Features (the facade discovers them before its
 * first read). Staff can decide a flag for one team, optionally until a date,
 * reset a team to the flag's rollout or definition, and, for flags defined
 * without `rollout: false`, turn one on for a share of teams. A decision
 * outranks a rollout; one past its date lapses on the next read. Each change
 * needs a reason and files a `support.flag_*` audit entry: a team decision on
 * the team (so it shows on the account page), a rollout on the flag.
 *
 * Also here: the keys that carry the `internal` scope (status probes, load
 * tests; `buddy maps:internal-key`, #107), whose traffic is never metered.
 */

import type { FeatureInfo, FeatureValue } from '@stacksjs/feature-flags'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { Feature, FeatureRolloutRefusedError } from '@stacksjs/feature-flags'
import type { ActivityRow, SupportEntry } from './activity'
import type { Staff } from './support'
import { INTERNAL_SCOPE } from '../Billing/meter'
import { clearUsageCache } from '../Billing/usage'
import { teamOfScopeKey, teamScope } from '../Support/features'
import { supportEntries } from './activity'
import { futureDate, recordSupport, requireReason, requireTeam } from './support'

/** The furthest ahead a flag decision or rollout may be set to end. */
export const MAX_FLAG_DAYS = 365

export interface FlagDecision {
  /** The team, when the decision is a team's; null for another kind of scope. */
  team: { id: number, name: string } | null
  scopeKey: string
  value: FeatureValue
  expiresAt: string | null
}

export interface FlagView extends FeatureInfo {
  rollout: boolean
  /** The running rollout, if any. */
  running: { percentage: number, value: FeatureValue, expiresAt: string | null } | null
  decisions: FlagDecision[]
}

export interface InternalKey {
  id: string | null
  name: string
  hint: string
  kind: string
  lastUsedAt: string | null
  project: { id: string | null, name: string }
  team: { id: number, name: string }
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null
}

/** A defined flag, or 404. */
async function requireFlag(raw: string): Promise<FeatureInfo> {
  const flags = await Feature.flags()
  const flag = flags.find(f => f.name === raw)
  if (!flag)
    throw new HttpError(404, 'No such feature flag.')
  return flag
}

async function teamNames(ids: number[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0)
    return new Map()
  const rows = await db.selectFrom('teams').select(['id', 'name']).where('id', 'in', unique).execute() as Array<{ id: number, name: string }>
  return new Map(rows.map(r => [Number(r.id), r.name]))
}

/** Every defined flag with its rollout and the teams it is decided for. */
export async function flagCatalog(): Promise<FlagView[]> {
  const flags = await Feature.flags()
  const views = await Promise.all(flags.map(async (flag) => {
    const [running, decisions] = await Promise.all([Feature.rolloutOf(flag.name), Feature.assignments(flag.name)])
    return { flag, running, decisions }
  }))
  const names = await teamNames(views.flatMap(v => v.decisions.map(d => teamOfScopeKey(d.scopeKey)).filter((id): id is number => id !== null)))
  return views.map(({ flag, running, decisions }) => ({
    ...flag,
    running: running ? { percentage: running.percentage, value: running.value, expiresAt: iso(running.expiresAt) } : null,
    decisions: decisions.map((d) => {
      const teamId = teamOfScopeKey(d.scopeKey)
      return {
        team: teamId !== null ? { id: teamId, name: names.get(teamId) ?? `Team ${teamId}` } : null,
        scopeKey: d.scopeKey,
        value: d.value,
        expiresAt: iso(d.expiresAt),
      }
    }),
  }))
}

export interface TeamFlag {
  name: string
  description: string | null
  value: FeatureValue
  /** `decision` when staff decided it for this team, otherwise the rollout or definition gave it. */
  source: 'decision' | 'default'
  expiresAt: string | null
}

/** A team's value of every flag, and which ones staff decided for it. */
export async function teamFlags(teamId: number): Promise<TeamFlag[]> {
  const flags = await Feature.flags()
  const scope = Feature.for(teamScope(teamId))
  return await Promise.all(flags.map(async (flag) => {
    const [value, decision] = await Promise.all([scope.value(flag.name), scope.assignment(flag.name)])
    return { name: flag.name, description: flag.description, value, source: decision ? 'decision' : 'default', expiresAt: iso(decision?.expiresAt ?? null) } satisfies TeamFlag
  }))
}

function optionalExpiry(raw: unknown, what: string, now: Date): Date | null {
  if (raw === undefined || raw === null || raw === '')
    return null
  return futureDate(raw, MAX_FLAG_DAYS, what, now)
}

function onOff(raw: unknown): boolean {
  if (raw === true || raw === 'true' || raw === 'on' || raw === 1 || raw === '1')
    return true
  if (raw === false || raw === 'false' || raw === 'off' || raw === 0 || raw === '0')
    return false
  throw new HttpError(422, 'value is "on" or "off".')
}

export interface TeamFlagInput {
  value: unknown
  expiresAt?: unknown
  reason: unknown
}

/** Turn a flag on or off for one team, until a date or until reset. */
export async function decideTeamFlag(staff: Staff, rawFlag: string, teamId: number, input: TeamFlagInput, now: Date = new Date()): Promise<FlagDecision> {
  const reason = requireReason(input.reason)
  const flag = await requireFlag(rawFlag)
  const team = await requireTeam(teamId)
  const value = onOff(input.value)
  const expiresAt = optionalExpiry(input.expiresAt, 'A flag decision', now)

  await Feature.for(teamScope(team.id)).activate(flag.name, value, { expiresAt })
  // Flags can change what a team is entitled to (internal-account); the usage cache holds entitlements.
  clearUsageCache()
  const until = expiresAt ? ` until ${expiresAt.toISOString().slice(0, 10)}` : ''
  await recordSupport(staff, 'flag_decided', team.id, `Turned ${flag.name} ${value ? 'on' : 'off'} for ${team.name}${until}`, reason, { flag: flag.name, value, expiresAt: iso(expiresAt) })
  return { team, scopeKey: `model:Team:${team.id}`, value, expiresAt: iso(expiresAt) }
}

/** Drop a team's decision, so the flag's rollout or definition applies to it again. */
export async function resetTeamFlag(staff: Staff, rawFlag: string, teamId: number, rawReason: unknown): Promise<void> {
  const reason = requireReason(rawReason)
  const flag = await requireFlag(rawFlag)
  const team = await requireTeam(teamId)
  const scope = Feature.for(teamScope(team.id))
  if (!await scope.assignment(flag.name))
    throw new HttpError(409, `${flag.name} is not decided for this account.`)
  await scope.forget(flag.name)
  clearUsageCache()
  await recordSupport(staff, 'flag_reset', team.id, `Reset ${flag.name} to its default for ${team.name}`, reason, { flag: flag.name })
}

export interface RolloutInput {
  percentage: unknown
  expiresAt?: unknown
  reason: unknown
}

/** Turn a flag on for a share of teams, until a date or until cleared. */
export async function setRollout(staff: Staff, rawFlag: string, input: RolloutInput, now: Date = new Date()): Promise<{ percentage: number, expiresAt: string | null }> {
  const reason = requireReason(input.reason)
  const flag = await requireFlag(rawFlag)
  if (!flag.rollout)
    throw new HttpError(422, `${flag.name} is decided account by account and takes no rollout.`)
  const percentage = Number(input.percentage)
  if (input.percentage === '' || input.percentage === null || !Number.isFinite(percentage) || percentage < 0 || percentage > 100)
    throw new HttpError(422, 'percentage is a number from 0 to 100.')
  const expiresAt = optionalExpiry(input.expiresAt, 'A rollout', now)
  try {
    await Feature.rollout(flag.name, percentage, { expiresAt })
  }
  catch (error) {
    if (error instanceof FeatureRolloutRefusedError)
      throw new HttpError(422, `${flag.name} is decided account by account and takes no rollout.`)
    throw error
  }
  clearUsageCache()
  const until = expiresAt ? ` until ${expiresAt.toISOString().slice(0, 10)}` : ''
  await recordSupport(staff, 'flag_rollout', null, `Rolled ${flag.name} out to ${percentage}% of accounts${until}`, reason, { flag: flag.name, percentage, expiresAt: iso(expiresAt) }, { type: 'FeatureFlag', id: flag.name })
  return { percentage, expiresAt: iso(expiresAt) }
}

/** Stop a flag's rollout. */
export async function clearRollout(staff: Staff, rawFlag: string, rawReason: unknown): Promise<void> {
  const reason = requireReason(rawReason)
  const flag = await requireFlag(rawFlag)
  if (!await Feature.rolloutOf(flag.name))
    throw new HttpError(409, `${flag.name} has no rollout running.`)
  await Feature.clearRollout(flag.name)
  clearUsageCache()
  await recordSupport(staff, 'flag_rollout_cleared', null, `Stopped the rollout of ${flag.name}`, reason, { flag: flag.name }, { type: 'FeatureFlag', id: flag.name })
}

/** Recent flag changes, newest first: rollouts and team decisions alike. */
export async function flagHistory(limit = 50): Promise<SupportEntry[]> {
  return supportEntries(await db.selectFrom('activities')
    .select(['id', 'type', 'description', 'user_id', 'properties', 'created_at'])
    .where('type', 'like', 'support.flag_%')
    .orderBy('id', 'desc')
    .limit(limit)
    .execute() as ActivityRow[])
}

/** Keys whose traffic is never metered or billed (the `internal` scope), not revoked. */
export async function internalKeys(): Promise<InternalKey[]> {
  const keys = await db.selectFrom('api_keys')
    .select(['uuid', 'owner_id', 'name', 'kind', 'hint', 'scopes', 'last_used_at'])
    .where('owner_type', '=', 'Project')
    .whereNull('revoked_at')
    .where('scopes', 'like', `%"${INTERNAL_SCOPE}"%`)
    .orderBy('id')
    .execute() as unknown as Array<{ uuid: string | null, owner_id: number | string, name: string, kind: string, hint: string, scopes: unknown, last_used_at: string | null }>
  // The LIKE narrows; the parsed scopes decide.
  const internal = keys.filter((k) => {
    try {
      const scopes = typeof k.scopes === 'string' ? JSON.parse(k.scopes) as unknown : k.scopes
      return Array.isArray(scopes) && scopes.includes(INTERNAL_SCOPE)
    }
    catch {
      return false
    }
  })
  if (internal.length === 0)
    return []
  const projects = await db.selectFrom('projects').select(['id', 'uuid', 'name', 'team_id']).where('id', 'in', [...new Set(internal.map(k => Number(k.owner_id)))]).execute() as Array<{ id: number, uuid: string | null, name: string, team_id: number }>
  const byId = new Map(projects.map(p => [Number(p.id), p]))
  const names = await teamNames(projects.map(p => Number(p.team_id)))
  return internal.flatMap((k) => {
    const project = byId.get(Number(k.owner_id))
    if (!project)
      return []
    const teamId = Number(project.team_id)
    return [{
      id: k.uuid,
      name: k.name,
      hint: k.hint,
      kind: k.kind,
      lastUsedAt: k.last_used_at,
      project: { id: project.uuid, name: project.name },
      team: { id: teamId, name: names.get(teamId) ?? `Team ${teamId}` },
    }]
  })
}
