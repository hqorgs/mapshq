/**
 * Admin dogfood tracking (#113): lists every internal app team (carrying the
 * `internal-account` feature flag), its projects, and its 30-day `/v1` request
 * volume, error rate, and latency so staff can track our own apps migrating
 * onto MapsHQ.
 */

import { requestStatsReport } from '../Billing/request-stats'
import Project from '../Models/Project'
import Team from '../Models/Team'
import { isInternalAccount } from '../Support/features'

export interface DogfoodTeamRow {
  teamId: number
  teamName: string
  projects: Array<{ id: number, uuid: string, name: string }>
  requests30d: number
  errors5xx30d: number
  errorRate: number
  medianLatencyMs: number | null
  p95LatencyMs: number | null
  /** The p95 is past the last latency bucket, so `p95LatencyMs` is a lower bound. */
  p95Over: boolean
}

/** Returns all teams flagged `internal-account` with their projects and 30-day request stats. */
export async function listDogfoodAccounts(now: Date = new Date()): Promise<DogfoodTeamRow[]> {
  const allTeams = await Team.all()
  const internalTeams: Array<{ id: number, name: string }> = []
  for (const team of allTeams) {
    const id = Number(team.id)
    if (await isInternalAccount(id))
      internalTeams.push({ id, name: String(team.name ?? `Team #${id}`) })
  }
  if (!internalTeams.length)
    return []

  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const start = new Date(end.getTime() - 29 * 86_400_000)
  const from = start.toISOString().slice(0, 10)
  const to = end.toISOString().slice(0, 10)
  const rows: DogfoodTeamRow[] = []

  for (const team of internalTeams) {
    const projects = (await Project.where('team_id', team.id).get())
      .filter((p: any) => !p.archivedAt && !p.archived_at)
      .map((p: any) => ({ id: Number(p.id), uuid: String(p.uuid), name: String(p.name) }))

    const stats = await requestStatsReport(team.id, { from, to })

    rows.push({
      teamId: team.id,
      teamName: team.name,
      projects,
      requests30d: stats.total,
      errors5xx30d: stats.serverErrors,
      errorRate: stats.total > 0 ? Number((stats.serverErrors / stats.total).toFixed(4)) : 0,
      medianLatencyMs: stats.medianMs,
      p95LatencyMs: stats.p95Ms,
      p95Over: stats.p95Over,
    })
  }

  return rows.sort((a, b) => b.requests30d - a.requests30d || a.teamName.localeCompare(b.teamName))
}
