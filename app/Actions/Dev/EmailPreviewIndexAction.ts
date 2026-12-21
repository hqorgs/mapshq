import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { EMAIL_PREVIEWS, emailPreviewsEnabled } from '../../Notifications/previews'

/** `GET /api/dev/emails` (#105): every customer email, linked to its preview. Local development only. */
export default new Action({
  name: 'EmailPreviewIndexAction',
  description: 'List the customer emails that can be previewed',
  method: 'GET',

  async handle() {
    if (!emailPreviewsEnabled())
      return response.json({ error: 'Not found' }, 404)
    const items = Object.keys(EMAIL_PREVIEWS)
      .map(name => `<li><a href="/api/dev/emails/${name}">${name}</a> (<a href="/api/dev/emails/${name}?format=text">text</a>)</li>`)
      .join('\n')
    return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>MapsHQ emails</title></head><body><h1>MapsHQ emails</h1><ul>\n${items}\n</ul></body></html>`, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  },
})
