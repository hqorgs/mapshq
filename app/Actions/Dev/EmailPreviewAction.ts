import { Action } from '@stacksjs/actions/runtime'
import { notificationEmailHtml, notificationEmailText } from '@stacksjs/notifications'
import { response } from '@stacksjs/router'
import { EMAIL_PREVIEWS, emailPreviewsEnabled } from '../../Notifications/previews'

/**
 * `GET /api/dev/emails/{name}` (#105): one customer email as it is sent, in
 * HTML, or as its plain-text part with `?format=text`. Local development only.
 */
export default new Action({
  name: 'EmailPreviewAction',
  description: 'Preview one customer email in HTML or text',
  method: 'GET',

  async handle(request) {
    const build = EMAIL_PREVIEWS[String(request.getParam('name') ?? '')]
    if (!emailPreviewsEnabled() || !build)
      return response.json({ error: 'Not found' }, 404)
    const payload = build()
    if (request.get('format') === 'text') {
      return new Response(`Subject: ${payload.subject}\n\n${notificationEmailText(payload as never)}`, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }
    return new Response(await notificationEmailHtml(payload as never), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  },
})
