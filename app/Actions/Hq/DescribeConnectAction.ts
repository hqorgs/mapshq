import { Action } from '@stacksjs/actions/runtime'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { approvableTeams } from '../../Hq/approval'
import { emailVerified, json } from '../../Hq/respond'
import { hq } from '../../Hq/service'

/**
 * `GET /api/cli/connect/{code}/describe`: which app is asking, and the teams the
 * member may connect it to. Signed in only, and an unknown, expired or approved
 * code all answer the same 404, so the page cannot be used to test codes.
 */
export default new Action({
  name: 'DescribeConnectAction',
  description: 'The app asking to connect, and the teams the member may connect it to (#109)',

  async handle(request: any) {
    const user = await authenticatedUser(request)
    if (!user?.id)
      return json({ error: 'Sign in to approve this connection.' }, 401)
    const described = await hq.describeConnect(String(request.params?.code ?? ''))
    if (!described)
      return json({ error: 'This connection request is no longer valid.' }, 404)
    return json({ app: described.app, expires_at: new Date(described.expiresAt).toISOString(), verified: emailVerified(user), teams: await approvableTeams(Number(user.id), described.app, request) })
  },
})
