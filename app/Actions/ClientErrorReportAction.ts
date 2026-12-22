import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { errorContext } from '@stacksjs/error-handling'
import { report } from '@stacksjs/logging'
import { response } from '@stacksjs/router'
import { scrubBrowserPayload, shouldDropBrowserError } from '../Support/browserErrors'

/**
 * Receives scrubbed browser error reports from web UIs (`resources/functions/reportError.ts`,
 * #101), filters third-party/aborted noise, attaches the release tag and (when
 * signed in on the dashboard) `team_id`, and forwards into Stacks' `report()`
 * pipeline so BugHQ receives browser errors without exposing ingest keys to
 * client code.
 */
export default new Action({
  name: 'ClientErrorReportAction',
  description: 'Ingest scrubbed browser errors into BugHQ with release tagging (#101)',
  method: 'POST',

  async handle(request: RequestInstance) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body.message !== 'string')
      return response.json({ accepted: false, reason: 'invalid_payload' }, 400)

    const raw = {
      message: body.message,
      name: typeof body.name === 'string' ? body.name : undefined,
      stack: typeof body.stack === 'string' ? body.stack : undefined,
      url: typeof body.url === 'string' ? body.url : undefined,
      filename: typeof body.filename === 'string' ? body.filename : undefined,
      route: typeof body.route === 'string' ? body.route : undefined,
      component: typeof body.component === 'string' ? body.component : undefined,
      breadcrumbs: Array.isArray(body.breadcrumbs) ? body.breadcrumbs as Array<{ message?: string, url?: string }> : undefined,
    }

    if (shouldDropBrowserError(raw))
      return response.json({ accepted: false, dropped: true }, 202)

    const clean = scrubBrowserPayload(raw)
    const err = new Error(clean.message)
    err.name = clean.name || 'BrowserError'
    if (clean.stack)
      err.stack = clean.stack

    // Signed in on the dashboard: the report names the team. Anonymous elsewhere.
    const teamId = await resolveAuthenticatedTeamId(request as never).catch(() => null)
    if (teamId)
      errorContext.setTag('team', teamId)
    const release = String(config.monitoring?.bughq?.release ?? '').trim() || undefined

    report(err, {
      label: '[browser] client error',
      context: {
        source: 'browser',
        route: clean.route || clean.url || 'unknown',
        component: clean.component,
        ...(release ? { release } : {}),
        ...(teamId ? { team_id: teamId } : {}),
      },
    })

    return response.json({ accepted: true }, 202)
  },
})
