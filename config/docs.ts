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

/** The page tag's attributes, or undefined where `config/analytics.ts` keeps analytics off. */
const analyticsTag = getAnalyticsHead(analytics).find(([tag]) => tag === 'script')?.[1]

/**
 * The public documentation's information architecture (#118). `docs/` also
 * holds internal decision records, runbooks and operations notes; only the
 * pages linked here are the customer documentation, and `srcExclude` keeps the
 * internal ones out of the site, its search and its sitemap.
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
  description: 'Maps, search and routing for North America and Europe: tiles, geocoding, directions and location data.',
  docsDir: './docs',
  outDir: './dist/docs',
  srcExclude: [
    'adr/**',
    'benchmarks/**',
    'data/**',
    'native/**',
    'operations/**',
    'privacy/**',
    'runbooks/**',
    'development.md',
    'quality.md',
    'testing.md',
    'security/claims.md',
    'security/hardening-checklist.md',
    'security/waf-rules.md',
    'tiles/fonts.md',
    'tiles/sprites.md',
  ],
  darkMode: 'auto',

  // The site's icons, so a docs tab looks like the rest of MapsHQ.
  head: [
    // The site's own icons and logo. A path alone would get `/docs` in front, where nothing serves them.
    ['link', { rel: 'icon', href: `${siteUrl}/favicon.svg`, type: 'image/svg+xml' }],
    ['link', { rel: 'icon', href: `${siteUrl}/favicon-32x32.png`, type: 'image/png', sizes: '32x32' }],
    ['link', { rel: 'apple-touch-icon', href: `${siteUrl}/apple-touch-icon.png` }],
    ['meta', { name: 'theme-color', content: '#0d7377' }],
  ],

  // The same cookie-free AnalyticsHQ tag the app's pages carry (#103), so the
  // docs are their own section in the funnel. BunPress keeps scripts out of
  // `head`. Off without a site id, and outside production and staging.
  analytics: {
    enabled: Boolean(analyticsTag),
    siteId: analyticsTag?.['data-site'],
    scriptSrc: analyticsTag?.src,
  },

  // Geist, the site's own face, served by the app rather than a font CDN.
  fonts: {
    preconnect: false,
    faces: [
      `@font-face { font-family: 'Geist'; src: url('/assets/fonts/geist/geist-latin.woff2') format('woff2'); font-weight: 100 900; font-style: normal; font-display: swap; }`,
      `@font-face { font-family: 'Geist Mono'; src: url('/assets/fonts/geist/geist-mono-latin.woff2') format('woff2'); font-weight: 100 900; font-style: normal; font-display: swap; }`,
    ],
  },

  // The status page (#106) and support (#108) sit in the docs header as well as the site footer.
  nav: [
    { text: 'Quickstart', link: '/quickstart' },
    { text: 'API', link: '/api/suggest' },
    { text: 'Pricing', link: 'https://mapshq.org/pricing' },
    { text: 'Changelog', link: 'https://mapshq.org/changelog' },
    { text: 'Status', link: mapshq.statusUrl },
    { text: 'Support', link: 'https://mapshq.org/support' },
  ],

  search: { enabled: true, provider: 'local' },

  markdown: {
    title: 'MapsHQ Documentation',
    meta: {
      description: 'Maps, search and routing for North America and Europe: tiles, geocoding, directions and location data.',
      author: 'MapsHQ',
      // What a shared docs link shows: the card the site's pages fall back to.
      ...(siteUrl
        ? {
            'og:image': `${siteUrl}/images/og-default.png`,
            'og:image:width': '1200',
            'og:image:height': '630',
            'og:image:alt': 'MapsHQ: maps, search and routing',
            'twitter:card': 'summary_large_image',
          }
        : {}),
    },
    syntaxHighlightTheme: 'github-dark',
    toc: {
      enabled: true,
      minDepth: 2,
      maxDepth: 3,
    },
    sidebar: { '/': sidebar },
    themeConfig: {
      logo: `${siteUrl}/images/brand/mapshq-mark.svg`,
      socialLinks: [{ icon: 'github', link: 'https://github.com/hqorgs/mapshq' }],
      // The site's accent (resources/assets/styles/tokens.css): teal, lighter
      // on dark so links keep their contrast.
      colors: {
        primary: '#0d7377',
      },
      fonts: {
        heading: `'Geist', ui-sans-serif, system-ui, sans-serif`,
        body: `'Geist', ui-sans-serif, system-ui, sans-serif`,
        mono: `'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace`,
      },
      css: [
        ':root { --bp-c-brand-soft: rgba(13, 115, 119, 0.12); --bp-button-brand-bg: #0d7377; --bp-button-brand-hover-bg: #0a5e61; --bp-button-brand-active-bg: #0a4f52; --bp-button-brand-text: #ffffff; }',
        'html.dark { --bp-c-brand-1: #5fd4ca; --bp-c-brand-2: #3fbfb4; --bp-c-brand-3: #3fbfb4; --bp-c-brand-soft: rgba(63, 191, 180, 0.16); --bp-button-brand-bg: #3fbfb4; --bp-button-brand-hover-bg: #5fd4ca; --bp-button-brand-active-bg: #8ae4dc; --bp-button-brand-text: #05211f; }',
        '.BPNavBarTitle-logo { width: 28px; height: 28px; margin-right: 10px; }',
      ].join('\n'),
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
