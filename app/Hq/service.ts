import type { HqProject, ProjectStore } from './adapter'
import { createApiKey, listApiKeys, verifyApiKeyValue } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db, getDatabaseDialect } from '@stacksjs/database'
import { createHqService, sqlConnectCodeStore } from '@stacksjs/hq/service'
import { appUrl } from '../Billing/subscriptions'
import { hqMeterReadings } from '../Billing/usage'
import Project from '../Models/Project'
import { projectOwner } from '../Support/apiKeys'
import { auditKey } from '../Support/audit'
import { legacyProjectSlug, projectSlug } from '../Support/projects'
import { ConnectRefusedError, createMapshqAdapter } from './adapter'

/**
 * The HQ service wired to MapsHQ (#109): projects are the team's `projects`,
 * keys are the same Stacks API keys the dashboard issues (#70, hashed at
 * rest), codes live in `hq_connect_codes` and usage is the team's billing
 * meters (#75, #83). routes/hq.ts mounts it.
 */

/** What the key an app geocodes with may do: everything a secret key does by default. */
export const INGEST_SCOPES = ['geocode', 'verify', 'batch', 'tiles'] as const
/** What the read key may do: read usage (`GET /api/v1/usage`, `GET /v1/usage`). */
export const READ_SCOPES = ['usage:read'] as const

const dialect = getDatabaseDialect() as 'sqlite' | 'mysql' | 'postgres'

function toProject(row: { uuid?: unknown, name?: unknown, team_id?: unknown, archived_at?: unknown, archivedAt?: unknown } | null | undefined): HqProject | null {
  if (!row)
    return null
  return { id: String(row.uuid), name: String(row.name), teamId: Number(row.team_id), archived: Boolean(row.archived_at ?? row.archivedAt) }
}

async function projectRow(teamId: number, name: string) {
  const slug = projectSlug(name)
  const row = await Project.where('team_id', teamId).where('slug', slug).first()
  if (row)
    return row
  // A project made before slugs were strict is stored under the old one.
  const legacy = legacyProjectSlug(name)
  return legacy === slug ? row : await Project.where('team_id', teamId).where('slug', legacy).first()
}

export const sqlProjectStore: ProjectStore = {
  async findByName(teamId, name) {
    return toProject(await projectRow(teamId, name) as never)
  },
  async create(teamId, name) {
    try {
      return toProject(await Project.create({ team_id: teamId, name, slug: projectSlug(name) }) as never)!
    }
    catch (error) {
      // Two approvals racing for one name: the unique (team_id, slug) lets one
      // insert win, and the other reuses its project.
      const existing = await projectRow(teamId, name)
      if (existing)
        return toProject(existing as never)!
      throw error
    }
  },
  async issueKeys(project, approvedBy) {
    const row = await Project.where('uuid', project.id).first()
    if (!row)
      throw new Error(`Project ${project.id} vanished during a connect.`)
    const owner = projectOwner(Number(row.id))
    const max = config.mapshq.keys.maxPerProject
    const live = (await listApiKeys(owner)).filter(k => !k.revokedAt).length
    if (live + 2 > max)
      throw new ConnectRefusedError('key_limit', `The project "${project.name}" already has ${live} of its ${max} keys. Revoke keys you no longer use in the dashboard, then run the connect command again.`)

    const ingest = await createApiKey({ owner, name: `hq:connect ${project.name}`, kind: 'secret', scopes: [...INGEST_SCOPES] })
    const read = await createApiKey({ owner, name: `hq:connect ${project.name} (usage)`, kind: 'secret', scopes: [...READ_SCOPES] })
    for (const created of [ingest, read])
      await auditKey('created', row as never, created.key, { properties: { scopes: created.key.scopes, via: 'hq_connect', approved_by: approvedBy } })
    return { ingestKey: ingest.plaintext, readKey: read.plaintext }
  },
  async findByReadKey(readKey) {
    const verified = await verifyApiKeyValue(readKey, { scopes: [...READ_SCOPES] })
    if (!verified.ok || verified.key.ownerType !== 'Project')
      return null
    const project = toProject(await Project.find(Number(verified.key.ownerId)) as never)
    if (!project || project.archived)
      return null
    const { teamSuspension } = await import('../Support/suspension')
    if (await teamSuspension(project.teamId))
      return null
    return project
  },
}

export const mapshqAdapter = createMapshqAdapter({
  projects: sqlProjectStore,
  codes: sqlConnectCodeStore(db, { dialect }),
  origin: () => appUrl(''),
  usage: teamId => hqMeterReadings(teamId),
})

// A code can be approved for the time the privacy policy states
// (config/mapshq.ts privacy.retention.connectCodesMinutes); PruneExpiredDataJob
// deletes the ones nobody approved.
export const hq = createHqService(mapshqAdapter, { codeTtlMs: Number(config.mapshq.privacy.retention.connectCodesMinutes) * 60_000 })
