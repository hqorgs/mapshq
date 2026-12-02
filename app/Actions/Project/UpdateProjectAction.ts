import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { findTeamProject, uniqueSlug } from '../../Support/projects'

export default new Action({
  name: 'UpdateProjectAction',
  description: 'Rename a project of the current team',
  method: 'PATCH',

  validations: {
    name: {
      rule: schema.string().required().min(1).max(100),
      message: 'A project name of 1 to 100 characters is required.',
    },
  },

  async handle(request) {
    const project = await findTeamProject(request, String(request.getParam('project')))
    if (project.archivedAt)
      return response.error('An archived project cannot be changed.', 409)
    const name = String(request.get('name') ?? '').trim()
    if (!name)
      return response.error('A project name of 1 to 100 characters is required.', 422)
    await project.update({ name, slug: await uniqueSlug(project.team_id, name, project.id) })
    return response.json({ data: project })
  },
})
