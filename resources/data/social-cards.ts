/**
 * The social cards (#129): one per public page, drawn by
 * `buddy generate:images` at deploy (config/images.ts) and named after the
 * page's path, so resources/partials/head.stx finds a page's card from its
 * canonical path alone (app/Support/seo.ts).
 *
 * The country and post cards come from the same data the pages render: the
 * coverage matrix and the posts in content/blog. A new post or launch country
 * gets its card on the next deploy without an edit here.
 */
import type { SocialCardPageConfig } from '@stacksjs/types'
import { join } from 'node:path'
import process from 'node:process'
import { loadPosts } from '@stacksjs/cms/blog'
import matrix from '../../database/data/coverage-matrix.json'

/** The pages every deploy draws a card for, before the generated ones. */
const fixed: SocialCardPageConfig[] = [
  { path: '/', eyebrow: 'Address autocomplete and geocoding', title: 'Find any address as it is typed.', subtitle: 'North America and Europe, on open address data, with a free plan.' },
  { path: '/coverage', eyebrow: 'Coverage', title: 'Where MapsHQ finds addresses', subtitle: 'Per country: data quality, sources and licences, from the live release.' },
  { path: '/attributions', eyebrow: 'Data sources', title: 'The open data behind MapsHQ', subtitle: 'Every source in the live release, its licence and its credit line.' },
  { path: '/compare/mapbox', eyebrow: 'Compare', title: 'MapsHQ vs Mapbox Search', subtitle: 'Session pricing at three volumes, features, coverage and terms.' },
  { path: '/compare/google', eyebrow: 'Compare', title: 'MapsHQ vs Google Places', subtitle: 'Autocomplete pricing at three volumes, features, coverage and terms.' },
  { path: '/changelog', eyebrow: 'Changelog', title: 'What changed in MapsHQ', subtitle: 'API, data, dashboard and SDK changes, and every data refresh.' },
  { path: '/blog', eyebrow: 'Blog', title: 'The MapsHQ blog', subtitle: 'How we build an address API on open data.' },
  { path: '/legal/terms', eyebrow: 'Legal', title: 'Terms of service' },
  { path: '/legal/privacy', eyebrow: 'Legal', title: 'Privacy policy' },
  { path: '/legal/dpa', eyebrow: 'Legal', title: 'Data processing agreement' },
  { path: '/legal/acceptable-use', eyebrow: 'Legal', title: 'Acceptable use policy' },
  { path: '/legal/subprocessors', eyebrow: 'Legal', title: 'Subprocessors' },
]

/** Every public page's card: the fixed pages, each launch country, each published post. */
export function socialCardPages(root: string = process.cwd()): SocialCardPageConfig[] {
  const countries = matrix.countries.map((country): SocialCardPageConfig => ({
    path: `/coverage/${country.code.toLowerCase()}`,
    eyebrow: 'Coverage',
    title: `Coverage in ${country.name}`,
    subtitle: 'Sources, licences, known gaps and example queries.',
  }))
  const posts = loadPosts({ dir: join(root, 'content/blog') }).map((post): SocialCardPageConfig => ({
    path: `/blog/${post.slug}`,
    eyebrow: 'Blog',
    title: post.title,
    ...(post.description ? { subtitle: post.description } : {}),
  }))
  return [...fixed, ...countries, ...posts]
}
