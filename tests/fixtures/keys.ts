import { createApiKey } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import Project from '../../app/Models/Project'
import { clearProjectTeamCache } from '../../app/Support/projects'
import { clearTeamSuspensionCache } from '../../app/Support/suspension'

const { default: Team } = await import('@stacksjs/defaults/app/Models/Team.ts' as string) as { default: any }

/**
 * A team and a project of it, for feature tests of `/v1` (#74): a key must
 * belong to a real project, whose team's plan sizes its limits (#76). `plan`
 * is a price key from config/saas.ts the team subscribes to; without one the
 * team is on Free. Made once per database; call it after `refreshDatabase()`.
 */
export async function testProject(name = 'Feature Tests', options: { plan?: string } = {}): Promise<{ teamId: number, projectId: number }> {
  const slug = name.toLowerCase().replace(/\s+/g, '-')
  const existing = await Project.where('slug', slug).first()
  if (existing)
    return { teamId: Number(existing.team_id), projectId: Number(existing.id) }
  const team = await Team.create({ name: `${name} Team` })
  const project = await Project.create({ team_id: team.id, name, slug })
  // Answers cached per team or project outlive `refreshDatabase()` in this
  // process, and ids restart after it: this team and project may share ids
  // with an earlier file's.
  clearProjectTeamCache()
  clearTeamSuspensionCache()
  invalidateEntitlements({ type: 'team', id: team.id })
  if (options.plan) {
    await db.insertInto('subscriptions').values({
      type: 'default',
      plan: options.plan,
      provider_id: `sub_test_${slug}`,
      provider_status: 'active',
      unit_price: 0,
      provider_type: 'stripe',
      owner_type: 'team',
      owner_id: String(team.id),
    } as never).execute()
    invalidateEntitlements({ type: 'team', id: team.id })
  }
  return { teamId: Number(team.id), projectId: Number(project.id) }
}

/**
 * The project the `/v1` feature suites share. A suite sends bursts well past
 * Free's 10 requests a second, as a paying customer would, so its team is on
 * Business; the Free limit itself is tested on a Free team of its own.
 */
export function featureProject(): Promise<{ teamId: number, projectId: number }> {
  return testProject('Feature Tests', { plan: 'mapshq_business_monthly' })
}

/** A secret key of the test project, with every scope unless told otherwise. */
export async function testKey(scopes: string[] = ['geocode', 'verify', 'batch', 'tiles', 'usage:read']): Promise<{ key: string, headers: { 'X-MapsHQ-Key': string } }> {
  const { projectId } = await featureProject()
  const { plaintext } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'feature tests', kind: 'secret', scopes })
  return { key: plaintext, headers: { 'X-MapsHQ-Key': plaintext } }
}
