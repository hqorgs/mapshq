import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { changelogFeed, changelogItems } from '../../Changelog/entries'
import { problemResponse, problemResponses } from '../../Support/ApiError'
import { siteUrl } from '../../Support/seo'

/**
 * `GET /changelog/feed.xml` (#129): the public changelog as RSS 2.0, the same
 * entries as /changelog. Served on the site's own origin through the
 * `/changelog/feed.xml` rewrite in config/server.ts.
 */
export default new Action({
  name: 'ChangelogFeedAction',
  description: 'The public changelog as an RSS feed',
  method: 'GET',

  responses: {
    200: { description: 'RSS 2.0 of the newest changelog entries' },
    ...problemResponses('internal_error'),
  },

  async handle() {
    try {
      const xml = changelogFeed(await changelogItems(), siteUrl())
      return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
