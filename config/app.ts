import type { AppConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'
import matrix from '../database/data/coverage-matrix.json'
import { FEATURE_SLUGS } from '../resources/data/features'

/** `/coverage/<code>` for every launch country. */
function coverageCountryPaths(): string[] {
  return matrix.countries.map(country => `/coverage/${country.code.toLowerCase()}`)
}

/**
 * **Application Configuration**
 *
 * This configuration defines all of your application options. Because Stacks is fully-typed,
 * you may hover any of the options below and the definitions will be provided. In case
 * you have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  name: env.APP_NAME ?? 'MapsHQ',
  // Shown on the starter page, the coming-soon page, and any page that sets
  // no description of its own.
  description: 'Address autocomplete and geocoding API for North America and Europe.',
  env: env.APP_ENV ?? 'local',
  url: env.APP_URL ?? 'mapshq.org',
  // Hosts that answer with a 301 to `url`, so each page has one URL (#129).
  redirectUrls: ['www.mapshq.org'],
  debug: env.DEBUG ?? false,
  key: env.APP_KEY,

  maintenanceMode: env.APP_MAINTENANCE ?? false,
  comingSoonMode: env.APP_COMING_SOON ?? false,
  comingSoonSecret: env.APP_COMING_SOON_SECRET ?? '',
  // docMode: true, // instead of example.com/docs, deploys example.com as main entry point for docs
  docMode: false,

  timezone: 'America/Los_Angeles',
  locale: 'en',
  fallbackLocale: 'en',
  cipher: 'aes-256-cbc',

  // /sitemap.xml and /robots.txt are generated from resources/views, in dev
  // and production alike. A page that says `noindex` (a robots meta tag, or
  // `const noindex = true` in its server script) is left out, as are dynamic
  // [param] routes, error pages and anything robots.txt disallows. A file you
  // put in public/ wins over the generated one.
  seo: {
    sitemap: {
      // The pages behind dynamic routes (#129): one per launch country, from
      // the coverage matrix the country pages render, and one per feature
      // (resources/data/features.ts). The blog's posts are added by Stacks
      // from content/blog.
      entries: () => [...coverageCountryPaths(), ...FEATURE_SLUGS.map(slug => `/features/${slug}`)],
      exclude: ['/styleguide/'],
    },
    robots: {
      // Added to the default '/api/': the signed-in areas and the API itself.
      disallow: ['/dashboard/', '/admin/', '/v1/'],
    },
  },
} satisfies AppConfig
