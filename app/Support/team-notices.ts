/**
 * The emails a team sends its members (#125), and who receives each.
 *
 * Every notice goes to the members whose role it concerns. Each of them may
 * turn a notice off for themselves in their notification settings, kept in the
 * framework's `notification_preferences` (email channel, category
 * `mapshq.<notice>`). The choice is the person's, so it applies in every team
 * they belong to.
 *
 * Two notices still reach the team's owners whatever they chose: a failed
 * payment and a used-up allowance, which stop the team's service if nobody
 * acts. Security alerts about a person's own sign-in and a key suspended for
 * abuse are not listed here: they always go out.
 */

import { db } from '@stacksjs/database'
import { filterChannelsByPreferences, getNotificationPreferences, setNotificationPreference } from '@stacksjs/notifications'

export interface TeamNoticeDefinition {
  label: string
  description: string
  /** The roles that receive it. */
  roles: readonly string[]
  /** Whether owners receive it even after turning it off. */
  ownersAlways: boolean
}

export const TEAM_NOTICES = {
  usage_warning: {
    label: 'Usage warnings',
    description: 'A meter passed a warning threshold of its monthly allowance (80% by default).',
    roles: ['owner', 'billing'],
    ownersAlways: false,
  },
  usage_limit: {
    label: 'Allowance used up',
    description: 'A meter used its whole monthly allowance. On Free, requests are refused until the month resets.',
    roles: ['owner', 'billing'],
    ownersAlways: true,
  },
  payment_failed: {
    label: 'Failed payments',
    description: 'A renewal could not be charged: the first failure and the last retry.',
    roles: ['owner', 'billing'],
    ownersAlways: true,
  },
  billing_changes: {
    label: 'Subscription changes',
    description: 'The subscription started, changed plan, was cancelled or resumed, or a failed payment went through after all.',
    roles: ['owner', 'billing'],
    ownersAlways: false,
  },
  invoices: {
    label: 'Invoices',
    description: 'An invoice was paid. The email says how much and links to the billing page, where it can be downloaded.',
    roles: ['owner', 'billing'],
    ownersAlways: false,
  },
  webhook_disabled: {
    label: 'Webhook endpoints switched off',
    description: 'An endpoint was disabled after failing repeatedly.',
    roles: ['owner', 'admin'],
    ownersAlways: false,
  },
  key_changes: {
    label: 'API key changes',
    description: 'A key was created, had its scopes or restrictions changed, was rotated or was revoked. The email names the key by its label and last four characters, never the key.',
    roles: ['owner', 'admin'],
    ownersAlways: false,
  },
  batch_ended: {
    label: 'Batch geocoding results',
    description: 'A batch geocoding job finished or failed. It goes to the member who created the key that submitted it, or to owners and admins when nobody did.',
    roles: ['owner', 'admin', 'member'],
    ownersAlways: false,
  },
  team_members: {
    label: 'Members joining and leaving',
    description: 'Someone accepted an invitation and joined the team, or left it. A member always hears when their own role changes or they are removed.',
    roles: ['owner', 'admin'],
    ownersAlways: false,
  },
} as const satisfies Record<string, TeamNoticeDefinition>

export type TeamNotice = keyof typeof TEAM_NOTICES

export const TEAM_NOTICE_KEYS = Object.keys(TEAM_NOTICES) as TeamNotice[]

export function isTeamNotice(value: unknown): value is TeamNotice {
  return typeof value === 'string' && Object.hasOwn(TEAM_NOTICES, value)
}

/** The preference category a notice is filed under. */
export function noticeCategory(notice: TeamNotice): string {
  return `mapshq.${notice}`
}

export interface NoticeRecipient {
  userId: number
  email: string
  role: string
}

/**
 * The active members of a team who receive `notice`: those holding one of its
 * roles who have not turned it off, and the owners when it reaches them
 * regardless. Each address once.
 */
export async function noticeRecipients(teamId: number, notice: TeamNotice): Promise<NoticeRecipient[]> {
  const definition: TeamNoticeDefinition = TEAM_NOTICES[notice]
  const rows = await db.selectFrom('team_members')
    .innerJoin('users', 'users.id', '=', 'team_members.user_id')
    .select(['users.id as user_id', 'users.email as email', 'team_members.role as role'])
    .where('team_members.team_id', '=', teamId)
    .where('team_members.status', '=', 'active')
    .where('team_members.role', 'in', [...definition.roles])
    .orderBy('team_members.id')
    .execute() as Array<{ user_id: number, email: string | null, role: string }>

  const seen = new Set<string>()
  const recipients: NoticeRecipient[] = []
  for (const row of rows) {
    if (!row.email)
      continue
    const address = row.email.toLowerCase()
    if (seen.has(address))
      continue
    const userId = Number(row.user_id)
    const always = definition.ownersAlways && row.role === 'owner'
    if (!always && (await filterChannelsByPreferences(userId, ['email'], noticeCategory(notice))).length === 0)
      continue
    seen.add(address)
    recipients.push({ userId, email: String(row.email), role: row.role })
  }
  return recipients
}

export interface NoticePreference {
  notice: TeamNotice
  label: string
  description: string
  /** Whether the person receives it, as far as their own choice goes. */
  enabled: boolean
  /** Whether their role in the given team receives it at all. */
  applies: boolean
  /** Whether it reaches them in that team even when turned off (they own it). */
  locked: boolean
}

/** A person's choice for every notice, read against their role in one team. */
export async function noticePreferences(userId: number, role: string | null): Promise<NoticePreference[]> {
  const global = await getNotificationPreferences(userId)
  const emailOff = global.get('email') === false
  const preferences: NoticePreference[] = []
  for (const notice of TEAM_NOTICE_KEYS) {
    const definition: TeamNoticeDefinition = TEAM_NOTICES[notice]
    const own = await getNotificationPreferences(userId, noticeCategory(notice))
    const applies = role !== null && definition.roles.includes(role)
    preferences.push({
      notice,
      label: definition.label,
      description: definition.description,
      enabled: !emailOff && own.get('email') !== false,
      applies,
      locked: applies && definition.ownersAlways && role === 'owner',
    })
  }
  return preferences
}

/** Turn notices on or off for a person. Unknown notices are ignored by the caller's validation. */
export async function setNoticePreferences(userId: number, choices: Partial<Record<TeamNotice, boolean>>): Promise<void> {
  for (const notice of TEAM_NOTICE_KEYS) {
    const enabled = choices[notice]
    if (typeof enabled === 'boolean')
      await setNotificationPreference(userId, 'email', enabled, noticeCategory(notice))
  }
}
