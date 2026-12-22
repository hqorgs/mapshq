/**
 * Telling people about changes to a team's membership (#105): managers who
 * have not turned the `team_members` notice off hear that someone joined or
 * left, and a person always hears about their own role, removal or ownership.
 * Sent from app/Listeners/Teams/, after the change is committed.
 */

import type { TeamChange } from '../Notifications/TeamChanged'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import { teamChanged } from '../Notifications/TeamChanged'
import { noticeRecipients } from './team-notices'

interface Person { userId: number, email: string, name: string }

async function teamName(teamId: number): Promise<string> {
  const row = await db.selectFrom('teams').select(['name']).where('id', '=', teamId).executeTakeFirst() as { name: string } | undefined
  return row?.name ? String(row.name) : 'your team'
}

/** A person as the team shows them: by name, else by email. */
async function person(userId: number): Promise<Person | null> {
  const row = await db.selectFrom('users').select(['id', 'name', 'email']).where('id', '=', userId).executeTakeFirst() as { id: number, name: string | null, email: string | null } | undefined
  return row?.email ? { userId: Number(row.id), email: String(row.email), name: row.name?.trim() || String(row.email) } : null
}

/** A failed send is logged, never thrown: the change it is about has already happened. */
async function send(teamId: number, to: { userId: number, email: string }, change: TeamChange): Promise<boolean> {
  const results = await notify({ userId: to.userId, email: to.email }, teamChanged(change), ['email'], { ignorePreferences: true })
  if (results.some(r => r.success))
    return true
  log.warn(`[team] mail about a ${change.kind} change to a member of team ${teamId} failed: ${results.map(r => r.error?.message).filter(Boolean).join('; ')}`)
  return false
}

/** Tell the managers that `userId` joined or left. The person themself is not told. Returns how many were. */
export async function mailMembership(teamId: number, userId: number, change: { kind: 'joined', role: string } | { kind: 'left' }): Promise<number> {
  const [team, member, managers] = await Promise.all([teamName(teamId), person(userId), noticeRecipients(teamId, 'team_members')])
  if (!member)
    return 0
  let sent = 0
  for (const manager of managers) {
    if (manager.userId !== userId && await send(teamId, manager, { ...change, team, member: member.name }))
      sent++
  }
  return sent
}

/** Tell a member that a manager changed their role or removed them. */
export async function mailMember(teamId: number, userId: number, change: { kind: 'removed' } | { kind: 'role_changed', from: string, to: string }): Promise<boolean> {
  const [team, member] = await Promise.all([teamName(teamId), person(userId)])
  return member ? await send(teamId, member, { ...change, team }) : false
}

/** Tell both sides of an ownership transfer. */
export async function mailOwnershipTransfer(teamId: number, fromId: number, toId: number): Promise<number> {
  const [team, from, to, membership] = await Promise.all([
    teamName(teamId),
    person(fromId),
    person(toId),
    db.selectFrom('team_members').select(['role']).where('team_id', '=', teamId).where('user_id', '=', fromId).executeTakeFirst() as Promise<{ role: string } | undefined>,
  ])
  if (!from || !to)
    return 0
  const sent = [
    await send(teamId, to, { kind: 'ownership_received', team, from: from.name }),
    await send(teamId, from, { kind: 'ownership_handed_over', team, to: to.name, role: membership?.role ?? 'member' }),
  ]
  return sent.filter(Boolean).length
}
