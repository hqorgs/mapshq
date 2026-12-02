import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import Project from '../../Models/Project'
import { requireTeamId, uniqueSlug } from '../../Support/projects'

export default new Action({
  name: 'CreateProjectAction',
  description: 'Create a project in the current team',
  method: 'POST',

  validations: {
    name: {
      rule: schema.string().required().min(1).max(100),
      message: 'A project name of 1 to 100 characters is required.',
    },
  },

  async handle(request) {
    const teamId = await requireTeamId(request)
    const name = String(request.get('name') ?? '').trim()
    if (!name)
      return response.error('A project name of 1 to 100 characters is required.', 422)
    const project = await Project.create({ name, slug: await uniqueSlug(teamId, name), team_id: teamId })
    return response.json({ data: project }, 201)
  },
})
