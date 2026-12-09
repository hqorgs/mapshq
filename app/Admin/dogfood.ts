/**
 * Admin dogfood tracking (#113): lists every internal app team (carrying the
 * `internal-account` feature flag), its projects, and its 30-day `/v1` request
 * volume, error rate, and latency so staff can track our own apps migrating
 * onto MapsHQ.
 */

import { db } from '@stacksjs/database'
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
}

/** Returns all teams flagged `internal-account` with their projects and 30-day request stats. */
export async function listDogfoodAccounts(): Promise<DogfoodTeamRow[]> {
  const allTeams = await Team.all()
  const internalTeams: Array<{ id: number, name: string }> = []
  for (const team of allTeams) {
    const id = Number(team.id)
    if (await isInternalAccount(id))
      internalTeams.push({ id, name: String(team.name ?? `Team #${id}`) })
  }
  if (!internalTeams.length)
    return []

  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)
  const rows: DogfoodTeamRow[] = []

  for (const team of internalTeams) {
    const projects = (await Project.where('team_id', team.id).get())
      .filter((p: any) => !p.archivedAt && !p.archived_at)
      .map((p: any) => ({ id: Number(p.id), uuid: String(p.uuid), name: String(p.name) }))

    let requests30d = 0
    let errors5xx30d = 0
    let weightedMs = 0
    let weightedCount = 0

    try {
      const stats = await db.selectFrom('request_stats')
        .select(['requests', 'status_5xx', 'latency_p50_ms'])
        .where('team_id', '=', team.id)
        .where('day', '>=', since)
        .execute() as Array<{ requests?: number, status_5xx?: number, latency_p50_ms?: number | null }>

      for (const s of stats) {
        const reqs = Number(s.requests ?? 0)
        requests30d += reqs
        errors5xx30d += Number(s.status_5xx ?? 0)
        if (s.latency_p50_ms !== null && s.latency_p50_ms !== undefined && reqs > 0) {
          weightedMs += Number(s.latency_p50_ms) * reqs
          weightedCount += reqs
        }
      }
    }
    catch {}

    rows.push({
      teamId: team.id,
      teamName: team.name,
      projects,
      requests30d,
      errors5xx30d,
      errorRate: requests30d > 0 ? Number((errors5xx30d / requests30d).toFixed(4)) : 0,
      medianLatencyMs: weightedCount > 0 ? Math.round((weightedMs / weightedCount) * 10) / 10 : null,
    })
  }

  return rows.sort((a, b) => b.requests30d - a.requests30d || a.teamName.localeCompare(b.teamName))
}
