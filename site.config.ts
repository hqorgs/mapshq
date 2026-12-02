// Site metadata and SEO. `buddy serve` loads this and injects the tags a page
// has not declared itself: canonical, Open Graph, Twitter card, favicon.
// Titles and descriptions belong to each page's useSeoMeta() call; `pages`
// holds only per-route overrides a page cannot express.
const description = 'Address typeahead, geocoding and maps APIs for North America and Europe, built on open data and Stacks.'

export default {
  name: 'MapsHQ',
  url: 'https://mapshq.org',
  description,
  seo: {
    siteName: 'MapsHQ',
    title: 'MapsHQ - Address typeahead and maps APIs',
    description,
    image: 'https://mapshq.org/images/og-default.png',
    favicon: '/favicon.svg',
    locale: 'en_US',
    type: 'website',
    twitter: 'stacksjs',
  },
  // The browser chrome colour per mode: the page background tokens in
  // resources/assets/styles/tokens.css. The colour mode itself is
  // config/ui.ts `app.colorMode`.
  theme: {
    colors: { light: '#f6f8fa', dark: '#0b1015' },
  },
  pages: {},
}
