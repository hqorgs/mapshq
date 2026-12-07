/**
 * Telling a team's key managers that a key changed (#105, #122): owners and
 * admins who have not turned the `key_changes` notice off. Sent from the key
 * listeners in app/Listeners/Keys/, after the change is made.
 */

import type { KeyChangedFacts } from '../Notifications/KeyChanged'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import { keyChanged } from '../Notifications/KeyChanged'
import { noticeRecipients } from './team-notices'

async function projectName(projectUuid: string): Promise<string> {
  const row = await db.selectFrom('projects').select(['name']).where('uuid', '=', projectUuid).executeTakeFirst() as { name: string } | undefined
  return row?.name ? String(row.name) : 'your project'
}

/** Email the team's key managers; returns how many were sent. A failed send is logged, never thrown. */
export async function mailKeyChange(teamId: number, projectUuid: string, facts: Omit<KeyChangedFacts, 'project'>): Promise<number> {
  const recipients = await noticeRecipients(teamId, 'key_changes')
  if (!recipients.length)
    return 0
  const payload = keyChanged({ ...facts, project: await projectName(projectUuid) })
  let sent = 0
  for (const recipient of recipients) {
    const results = await notify({ userId: recipient.userId, email: recipient.email }, payload, ['email'], { ignorePreferences: true })
    if (results.some(r => r.success))
      sent++
    else
      log.warn(`[keys] mail about a ${facts.change} key to a member of team ${teamId} failed: ${results.map(r => r.error?.message).filter(Boolean).join('; ')}`)
  }
  return sent
}
