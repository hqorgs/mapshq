import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { findTeamProject, uniqueSlug } from '../../Support/projects'

/**
 * Rename a project, or change what its batch geocoding jobs send when they
 * end (#143): `batch_email` and `batch_webhook`, each on unless turned off,
 * and overridden per job by `notify` on POST /v1/batch.
 */
export default new Action({
  name: 'UpdateProjectAction',
  description: 'Rename a project of the current team, or change its batch notification defaults',
  method: 'PATCH',

  validations: {
    name: {
      rule: schema.string().min(1).max(100),
      message: 'A project name of 1 to 100 characters is required.',
    },
  },

  async handle(request) {
    const project = await findTeamProject(request, String(request.getParam('project')))
    if (project.archivedAt)
      return response.error('An archived project cannot be changed.', 409)

    const changes: Record<string, unknown> = {}
    const rawName = request.get('name')
    if (rawName !== undefined && rawName !== null) {
      const name = String(rawName).trim()
      if (!name)
        return response.error('A project name of 1 to 100 characters is required.', 422)
      changes.name = name
      changes.slug = await uniqueSlug(project.team_id, name, project.id)
    }
    for (const field of ['batch_email', 'batch_webhook'] as const) {
      const value = request.get(field)
      if (value === undefined || value === null)
        continue
      if (typeof value !== 'boolean')
        return response.error(`${field} must be true or false.`, 422)
      changes[field] = value
    }
    if (!Object.keys(changes).length)
      return response.error('Send a name, batch_email or batch_webhook to change.', 422)

    await project.update(changes)
    return response.json({ data: project })
  },
})
