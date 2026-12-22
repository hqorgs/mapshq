/**
 * The public changelog (#129): what changed in MapsHQ, newest first.
 *
 * Two kinds of entry, merged by date:
 * - notes people write about the API, data, dashboard and SDKs, as markdown
 *   in content/changelog (frontmatter: `title`, `date`, `description`,
 *   `tags`), read with the Stacks CMS blog loader so drafts stay out;
 * - data refreshes, recorded when a release goes live (app/Changelog/data-refresh.ts).
 *
 * The page, its feed and the sitemap all read `changelogItems`, so an entry is
 * in every one of them or in none.
 */
import { join } from 'node:path'
import process from 'node:process'
import { formatPostDate, loadPost, loadPosts, renderPostBody } from '@stacksjs/cms/blog'
import { generateRssFeed } from '@stacksjs/cms/feeds'
import type { DataRefresh, DataRefreshCountry } from './data-refresh'
import { dataRefreshes } from './data-refresh'

/** What a note may be filed under; a data refresh is always `Data`. */
export const CHANGELOG_TAGS = ['API', 'Data', 'Dashboard', 'SDK', 'Studio'] as const
export type ChangelogTag = typeof CHANGELOG_TAGS[number]

export interface ChangelogItem {
  /** The entry's anchor on /changelog: the note's slug, or `data-<release>`. */
  id: string
  kind: 'note' | 'data'
  title: string
  /** ISO time: the note's date, or when the release went live. */
  date: string
  /** "December 6, 2026". */
  day: string
  summary: string
  /** The note's body as HTML; empty for a data refresh, which the page lays out from `refresh`. */
  html: string
  tags: ChangelogTag[]
  refresh: (DataRefresh & { changed: DataRefreshCountry[] }) | null
}

/** content/changelog under `root`. */
export function changelogDir(root: string = process.cwd()): string {
  return join(root, 'content/changelog')
}

/** A note's `tags:` (`API, SDK`, brackets and quotes allowed), keeping only the known ones, in their order. */
export function parseTags(raw: string | undefined): ChangelogTag[] {
  const named = new Set(String(raw ?? '').replace(/[[\]"']/g, '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean))
  return CHANGELOG_TAGS.filter(tag => named.has(tag.toLowerCase()))
}

/** Tags a note names that are not one of {@link CHANGELOG_TAGS}: a typo the tests catch. */
export function unknownTags(raw: string | undefined): string[] {
  const known = new Set(CHANGELOG_TAGS.map(t => t.toLowerCase()))
  return String(raw ?? '').replace(/[[\]"']/g, '').split(',').map(t => t.trim()).filter(t => t && !known.has(t.toLowerCase()))
}

const count = (n: number): string => n.toLocaleString('en-US')

/** "+2.1%", "-0.4%", or "new" when there is nothing to compare with. */
export function changeText(country: DataRefreshCountry): string {
  if (country.change === 'added')
    return 'new'
  if (country.change === 'removed')
    return 'removed'
  if (!country.previousAddressPoints)
    return country.addressPoints ? 'new' : '0%'
  const pct = (country.addressPoints - country.previousAddressPoints) / country.previousAddressPoints * 100
  const rounded = Math.round(pct * 10) / 10
  return `${rounded > 0 ? '+' : ''}${rounded}%`
}

/** One line on what a refresh changed, for the feed and the page's summary. */
export function refreshSummary(refresh: DataRefresh): string {
  const changed = refresh.countries.filter(c => c.change !== 'unchanged')
  const total = `${count(refresh.addressPoints)} address points across ${refresh.countries.filter(c => c.change !== 'removed').length} countries.`
  if (!refresh.previousRelease)
    return `First data release: ${total}`
  if (changed.length === 0)
    return `Refreshed from the latest sources with no change in coverage: ${total}`
  const shown = changed.slice(0, 5).map(c => `${c.name} ${changeText(c)}`).join(', ')
  const more = changed.length > 5 ? ` and ${changed.length - 5} more` : ''
  return `${changed.length} ${changed.length === 1 ? 'country' : 'countries'} changed (${shown}${more}). ${total}`
}

function noteItems(root: string): ChangelogItem[] {
  const dir = changelogDir(root)
  return loadPosts({ dir }).flatMap((meta) => {
    const post = loadPost(meta.slug, { dir })
    if (!post)
      return []
    const date = new Date(post.date)
    return [{
      id: post.slug,
      kind: 'note' as const,
      title: post.title,
      date: date.toISOString(),
      day: formatPostDate(post.date),
      summary: post.description,
      html: renderPostBody(post.body, { publicDir: join(root, 'public') }),
      tags: parseTags(post.frontmatter.tags),
      refresh: null,
    }]
  })
}

function refreshItem(refresh: DataRefresh): ChangelogItem {
  return {
    id: `data-${refresh.release}`,
    kind: 'data',
    title: `Data refresh: release ${refresh.release}`,
    date: refresh.publishedAt,
    day: formatPostDate(refresh.publishedAt.slice(0, 10)),
    summary: refreshSummary(refresh),
    html: '',
    tags: ['Data'],
    refresh: { ...refresh, changed: refresh.countries.filter(c => c.change !== 'unchanged') },
  }
}

/** Every entry, newest first; a note and a refresh on the same day keep the note first. */
export async function changelogItems(options: { root?: string, limit?: number } = {}): Promise<ChangelogItem[]> {
  const root = options.root ?? process.cwd()
  const refreshes = (await dataRefreshes(options.limit ?? 50)).map(refreshItem)
  const items = [...noteItems(root), ...refreshes]
  items.sort((a, b) => b.date.localeCompare(a.date) || (a.kind === b.kind ? 0 : a.kind === 'note' ? -1 : 1))
  return items.slice(0, options.limit ?? 50)
}

/** `/changelog/feed.xml`: RSS 2.0 of the newest entries, linking each to its anchor on /changelog. */
export function changelogFeed(items: readonly ChangelogItem[], origin: string): string {
  const base = origin.replace(/\/+$/, '')
  return generateRssFeed({
    title: 'MapsHQ changelog',
    link: `${base}/changelog`,
    description: 'API, data, dashboard and SDK changes in MapsHQ, and every data refresh.',
    feedUrl: `${base}/changelog/feed.xml`,
    language: 'en',
    lastBuildDate: items[0]?.date ?? null,
    items: items.map(item => ({
      title: item.title,
      link: `${base}/changelog#${item.id}`,
      guid: `${base}/changelog#${item.id}`,
      isPermaLink: true,
      description: item.summary,
      ...(item.html ? { content: item.html } : {}),
      pubDate: item.date,
      categories: [...item.tags],
    })),
  })
}
