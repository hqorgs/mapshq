import type { NotificationPayload } from '@stacksjs/notifications'
import { siteUrl } from '../Support/seo'

/**
 * What changed in a team's membership (#105), told to the people it concerns:
 * managers hear that someone joined or left, a member hears that their own
 * role changed or that they were removed, and both sides of an ownership
 * transfer hear it. Members are named as the team shows them, by name or
 * email; nothing else about them is included.
 */
export type TeamChange =
  | { kind: 'joined', team: string, member: string, role: string }
  | { kind: 'left', team: string, member: string, role: string }
  | { kind: 'removed', team: string }
  | { kind: 'role_changed', team: string, from: string, to: string }
  | { kind: 'ownership_received', team: string, from: string }
  | { kind: 'ownership_handed_over', team: string, to: string, role: string }

/** `billing` → `Billing`: a role as the members page writes it. */
export function roleName(role: string): string {
  return role ? role.charAt(0).toUpperCase() + role.slice(1).replace(/_/g, ' ') : 'Member'
}

export function membersUrl(): string {
  return `${siteUrl()}/dashboard/members`
}

export function teamChanged(change: TeamChange): NotificationPayload {
  const members = { url: membersUrl(), label: 'See the team\'s members' }
  switch (change.kind) {
    case 'joined':
      return {
        subject: `${change.member} joined ${change.team}`,
        body: `${change.member} accepted the invitation and joined ${change.team} as ${roleName(change.role)}.\n\nYou can change their role or remove them on the members page.`,
        action: members,
        data: { change: change.kind, team: change.team, role: change.role },
      }
    case 'left':
      return {
        subject: `${change.member} left ${change.team}`,
        body: `${change.member}, who was ${roleName(change.role)}, left ${change.team}. Their API keys and projects stay with the team.\n\nIf they created keys only they used, review them on the keys page.`,
        action: members,
        data: { change: change.kind, team: change.team, role: change.role },
      }
    case 'removed':
      return {
        subject: `You were removed from ${change.team}`,
        body: `A manager of ${change.team} removed you from the team. You no longer see its projects, keys or usage, and keys you created there stay with the team.\n\nIf you think this was a mistake, ask the team's owner to invite you again.`,
        action: { url: `${siteUrl()}/dashboard`, label: 'Open your dashboard' },
        data: { change: change.kind, team: change.team },
      }
    case 'role_changed':
      return {
        subject: `Your role in ${change.team} is now ${roleName(change.to)}`,
        body: `A manager of ${change.team} changed your role from ${roleName(change.from)} to ${roleName(change.to)}. What you can see and change in the team follows the new role at once.`,
        action: members,
        data: { change: change.kind, team: change.team, from: change.from, to: change.to },
      }
    case 'ownership_received':
      return {
        subject: `You now own ${change.team}`,
        body: `${change.from} transferred ownership of ${change.team} to you. As its owner you manage its plan and billing, its members, and deleting the team.`,
        action: members,
        data: { change: change.kind, team: change.team },
      }
    case 'ownership_handed_over':
      return {
        subject: `${change.team} now belongs to ${change.to}`,
        body: `You transferred ownership of ${change.team} to ${change.to}. You stay in the team as ${roleName(change.role)}.\n\nIf you did not do this, change your password and contact support at once.`,
        action: members,
        data: { change: change.kind, team: change.team, role: change.role },
      }
  }
}
