/**
 * Resolve `{ teamId, projectId, limit }` for overlay CRUD actions (#153).
 *
 * Works for both:
 * - `/v1/overlays` (authenticated via `RequireMapsKey` with a secret key)
 * - `/api/overlays` (authenticated dashboard member + optional `?project=<uuid>`)
 */

import type { TeamAuthRequest } from '@stacksjs/auth'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { entitlementsFor } from '../../Billing/entitlements'
import Project from '../../Models/Project'
import { ApiError } from '../../Support/ApiError'
import { findTeamProject, requireTeamId } from '../../Support/projects'

export interface OverlayScope {
  teamId: number
  projectId: number
  limit: number | null
}

interface ScopedRequest {
  _maps?: MapsKeyContext
  get: (name: string) => unknown
}

export async function resolveOverlayScope(request: unknown): Promise<OverlayScope> {
  const req = request as ScopedRequest
  if (req._maps) {
    if (req._maps.key.kind !== 'secret')
      throw new ApiError('scope_not_allowed', 'Overlay management requires a secret API key')
    return {
      teamId: req._maps.teamId,
      projectId: req._maps.projectId,
      limit: req._maps.entitlements.overlayPlaces,
    }
  }

  const teamId = await requireTeamId(request as TeamAuthRequest)
  const rawProject = String(req.get('project') ?? '').trim()
  let projectId: number
  if (rawProject) {
    const project = await findTeamProject(request as TeamAuthRequest, rawProject)
    projectId = Number(project.id)
  }
  else {
    const first = await Project.where('team_id', teamId).orderByAsc('id').first()
    if (!first)
      throw new ApiError('not_found', 'Create a project before adding private overlays')
    projectId = Number(first.id)
  }
  const granted = await entitlementsFor(teamId)
  return { teamId, projectId, limit: granted.overlayPlaces }
}
