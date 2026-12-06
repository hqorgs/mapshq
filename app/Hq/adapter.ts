import type { ConnectCodeStore, ConnectGrant, HqServiceAdapter, MeterReading, ReadPrincipal } from '@stacksjs/hq/service'

/**
 * MapsHQ's side of the HQ connect contract (#109, `@stacksjs/hq/service`).
 *
 * `buddy hq:connect mapshq` in another Stacks app asks for a code, a signed-in
 * member approves it on /cli/connect with the confirmation code their
 * terminal shows, and the CLI collects two keys: a secret key the app
 * geocodes with (`MAPSHQ_KEY`) and a `usage:read` key its server reads usage
 * with (`MAPSHQ_READ_KEY`), plus the project's id (`MAPSHQ_PROJECT_ID`).
 *
 * The account is the team the member approves for; the project is the team's
 * project named after the app, created on the first connect and reused after.
 * Usage is the team's, because plans and quotas are.
 *
 * Nothing here touches the database: it is handed a `ProjectStore`, so the
 * package's contract suite runs against this same code with memory stores
 * (tests/feature/accounts/hq-contract.test.ts).
 */

export interface HqProject {
  /** The project's public id (its uuid). */
  id: string
  name: string
  teamId: number
  archived: boolean
}

export interface ProjectStore {
  /** The team's project for this app name (its slug), archived or not. */
  findByName: (teamId: number, name: string) => Promise<HqProject | null>
  /** Create it, or answer the one a concurrent connect just created. */
  create: (teamId: number, name: string) => Promise<HqProject>
  /**
   * Mint the pair for one connect. The only time either key is readable; what
   * is kept is a hash. Refuses (ConnectRefusedError) when the project has no
   * room for two more keys.
   */
  issueKeys: (project: HqProject, approvedBy: number) => Promise<{ ingestKey: string, readKey: string }>
  /** The project a presented `usage:read` key belongs to, or null for any other value. */
  findByReadKey: (readKey: string) => Promise<HqProject | null>
}

/** The member approving, and the team they approve for (checked by the route). */
export interface HqUser {
  id: number
  teamId: number
}

/** A connect the account cannot take; the approve route answers 409 with the message. */
export class ConnectRefusedError extends Error {
  constructor(public readonly reason: 'project_archived' | 'key_limit', message: string) {
    super(message)
    this.name = 'ConnectRefusedError'
  }
}

export interface MapshqAdapterDeps {
  projects: ProjectStore
  codes: ConnectCodeStore
  /** Public web origin, no trailing slash. */
  origin: () => string
  /** The team's standing on each billing meter. */
  usage: (teamId: number) => Promise<MeterReading[]>
}

export function createMapshqAdapter(deps: MapshqAdapterDeps): HqServiceAdapter<HqUser> {
  async function provision(user: HqUser, { app }: { app: string }): Promise<ConnectGrant> {
    if (!Number.isInteger(user?.id) || !Number.isInteger(user?.teamId))
      throw new TypeError('A connect can only be approved by a signed-in member for one of their teams.')

    const project = await deps.projects.findByName(user.teamId, app) ?? await deps.projects.create(user.teamId, app)
    if (project.archived)
      throw new ConnectRefusedError('project_archived', `The project "${project.name}" is archived. Restore it in the dashboard, then run the connect command again.`)
    // A reused project gets a fresh pair for this connect: keys are stored
    // hashed, so a first machine's cannot be handed out again, and each
    // machine's pair can be revoked alone.
    const { ingestKey, readKey } = await deps.projects.issueKeys(project, user.id)
    return {
      project: { id: project.id, name: project.name },
      ingestKey,
      readKey,
      dashboardUrl: `${deps.origin()}/dashboard/projects/${encodeURIComponent(project.id)}`,
    }
  }

  async function authenticateReadKey(readKey: string): Promise<ReadPrincipal | null> {
    const project = await deps.projects.findByReadKey(readKey)
    return project ? { owner: String(project.teamId), project: project.id } : null
  }

  return {
    service: 'mapshq',
    approveUrl: code => `${deps.origin()}/cli/connect?code=${encodeURIComponent(code)}`,
    upgradeUrl: () => `${deps.origin()}/pricing`,
    codes: deps.codes,
    provision,
    authenticateReadKey,
    usage: principal => deps.usage(Number(principal.owner)),
  }
}

/** A `ProjectStore` held in memory, for the contract suite. */
export function createMemoryProjectStore(): ProjectStore {
  const projects = new Map<string, HqProject>()
  const readKeys = new Map<string, HqProject>()
  const key = (teamId: number, name: string): string => `${teamId}/${name.toLowerCase()}`
  return {
    async findByName(teamId, name) {
      return projects.get(key(teamId, name)) ?? null
    },
    async create(teamId, name) {
      const existing = projects.get(key(teamId, name))
      if (existing)
        return existing
      const project = { id: crypto.randomUUID(), name, teamId, archived: false }
      projects.set(key(teamId, name), project)
      return project
    },
    async issueKeys(project) {
      const pair = { ingestKey: `mapshq_sk_${crypto.randomUUID()}`, readKey: `mapshq_sk_${crypto.randomUUID()}` }
      readKeys.set(pair.readKey, project)
      return pair
    },
    async findByReadKey(readKey) {
      return readKeys.get(readKey) ?? null
    },
  }
}
