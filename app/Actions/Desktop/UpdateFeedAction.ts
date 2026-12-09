import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { readDesktopFeed } from '../../Support/desktopUpdateFeed'

/**
 * Serves the signed MapsHQ Studio update feed (`GET /api/desktop/updates.json`)
 * and architecture-aware download redirect (`GET /api/desktop/download?arch=arm64|x64`, #139).
 */
export default new Action({
  name: 'UpdateFeedAction',
  description: 'Serve signed MapsHQ Studio update manifest and macOS download redirect (#139)',
  method: 'GET',

  handle(request: RequestInstance) {
    const feed = readDesktopFeed()
    if (!feed)
      return response.json({ error: 'No MapsHQ Studio release is published yet.' }, 404)

    const url = new URL(request.url, 'http://localhost')
    if (url.pathname.endsWith('/download')) {
      const arch = String(request.get('arch') || 'arm64').toLowerCase()
      const key = arch === 'x64' || arch === 'x86_64' || arch === 'intel' ? 'darwin-x86_64' : 'darwin-aarch64'
      const artifact = feed.platforms[key] ?? feed.platforms['darwin-aarch64'] ?? feed.platforms['darwin-x86_64']
      if (!artifact)
        return response.json({ error: 'No macOS artifact available for requested architecture.' }, 404)
      return new Response(null, {
        status: 302,
        headers: {
          Location: artifact.url,
          'Cache-Control': 'no-store',
        },
      })
    }

    return new Response(JSON.stringify(feed), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=300',
      },
    })
  },
})
