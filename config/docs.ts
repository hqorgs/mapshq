import type { BunPressOptions } from '@stacksjs/bunpress'
import { getAnalyticsHead } from '@stacksjs/analytics'
import { env } from '@stacksjs/env'
import analytics from './analytics'
import mapshq from './mapshq'

/**
 * **Documentation Configuration**
 *
 * Your app's documentation site, built with BunPress from `docs/`. There is no
 * `docs/` until you create one: add `docs/index.md` and `buddy dev` serves it
 * at /docs, and `buddy deploy` builds it.
 */

// APP_URL is often a bare host, which is not a URL on its own.
const appUrl = String(env.APP_URL || '').replace(/\/+$/, '')
const siteUrl = appUrl && !/^https?:\/\//.test(appUrl) ? `https://${appUrl}` : appUrl

/**
 * The public documentation's information architecture (#118). `docs/` also
 * holds internal decision records, runbooks and operations notes; only the
 * pages linked here are the customer documentation.
 */
const sidebar = [
  {
    text: 'Get started',
    items: [
      { text: 'Introduction', link: '/' },
      { text: 'Quickstart', link: '/quickstart' },
      { text: 'Sessions and billing units', link: '/concepts/sessions' },
      { text: 'Publishable and secret keys', link: '/concepts/keys' },
    ],
  },
  {
    text: 'Guides',
    items: [
      { text: 'Location bias', link: '/concepts/bias' },
      { text: 'Result confidence', link: '/concepts/confidence' },
      { text: 'Attribution', link: '/concepts/attribution' },
      { text: 'Stacks apps', link: '/guides/stacks' },
      { text: 'React', link: '/guides/react' },
      { text: 'Vue', link: '/guides/vue' },
      { text: 'Svelte', link: '/guides/svelte' },
      { text: 'SolidJS', link: '/guides/solid' },
      { text: 'Nuxt', link: '/guides/nuxt' },
      { text: 'stx', link: '/guides/stx' },
      { text: 'React Native', link: '/guides/react-native' },
      { text: 'Plain HTML', link: '/guides/html' },
      { text: 'Server-side', link: '/guides/server' },
      { text: 'MCP server', link: '/guides/mcp' },
      { text: 'Navigation', link: '/guides/navigation' },
      { text: 'From Mapbox', link: '/migration/from-mapbox' },
      { text: 'From Google', link: '/migration/from-google' },
    ],
  },
  {
    text: 'API reference',
    items: [
      { text: 'Suggest and retrieve', link: '/api/suggest' },
      { text: 'Search', link: '/api/search' },
      { text: 'Reverse', link: '/api/reverse' },
      { text: 'Verify', link: '/api/verify' },
      { text: 'Batch', link: '/api/batch' },
      { text: 'Points of interest', link: '/api/pois' },
      { text: 'Postcodes', link: '/api/postcodes' },
      { text: 'Timezone', link: '/api/timezone' },
      { text: 'Boundaries', link: '/api/boundaries' },
      { text: 'Tiles', link: '/api/tiles' },
      { text: 'Routing', link: '/api/routing' },
      { text: 'Errors', link: '/api/errors' },
      { text: 'API keys', link: '/api/api-keys' },
      { text: 'Webhooks', link: '/api/webhooks' },
    ],
  },
  {
    text: 'Data and coverage',
    items: [
      { text: 'Coverage', link: '/api/coverage' },
      { text: 'Coverage roadmap', link: '/roadmap/coverage' },
    ],
  },
  {
    text: 'Billing and limits',
    items: [
      { text: 'Rate limits and quotas', link: '/limits' },
      { text: 'Usage', link: '/api/usage-metering' },
      { text: 'Billing', link: '/api/billing' },
    ],
  },
]

const config: BunPressOptions = {
  verbose: false,
  title: 'MapsHQ Documentation',
  description: 'Address autocomplete, geocoding and maps for North America and Europe.',
  docsDir: './docs',
  outDir: './dist/docs',
  darkMode: 'auto',

  // The same cookie-free AnalyticsHQ tag the app's pages carry (#103), so the
  // docs are their own section in the funnel. Empty without a site id.
  head: getAnalyticsHead(analytics).map(([tag, attributes]) => [tag, attributes]),

  // The status page sits in the docs header as well as the site footer (#106).
  nav: [
    { text: 'Quickstart', link: '/quickstart' },
    { text: 'API', link: '/api/suggest' },
    { text: 'Pricing', link: 'https://mapshq.org/pricing' },
    { text: 'Changelog', link: 'https://mapshq.org/changelog' },
    { text: 'Status', link: mapshq.statusUrl },
  ],

  search: { enabled: true, provider: 'local' },

  markdown: {
    title: 'MapsHQ Documentation',
    meta: {
      description: 'Address autocomplete, geocoding and maps for North America and Europe.',
      author: 'MapsHQ',
    },
    syntaxHighlightTheme: 'github-dark',
    toc: {
      enabled: true,
      minDepth: 2,
      maxDepth: 3,
    },
    sidebar: { '/': sidebar },
    themeConfig: {
      editLink: {
        pattern: 'https://github.com/hqorgs/mapshq/edit/main/docs/:path',
        text: 'Edit this page on GitHub',
      },
      lastUpdated: true,
    },
  },

  sitemap: {
    enabled: Boolean(siteUrl),
    baseUrl: siteUrl ? `${siteUrl}/docs` : '',
  },

  robots: {
    enabled: true,
  },
}

export default config
