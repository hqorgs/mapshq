import type { NotificationPayload } from '@stacksjs/notifications'
import competitorsJson from '../../content/compare/competitors.json'
import { siteUrl } from '../Support/seo'

/**
 * The comparison pages' quarterly re-verification (#117). Every competitor
 * claim in `content/compare/competitors.json` cites a vendor page read on a
 * given date. Once `lastVerified` is a review period old, ops are mailed the
 * sources to read again, then weekly until someone re-verifies them and moves
 * `lastVerified` forward.
 */

/** Days in each review period `reviewEvery` may name. */
export const REVIEW_PERIOD_DAYS = { month: 30, quarter: 91, year: 365 } as const

/** Days between reminders once a review is overdue. */
export const REMIND_EVERY_DAYS = 7

export interface CompareSource { id: string, title: string, url: string, read: string }

export interface CompareFacts {
  lastVerified: string
  reviewEvery: string
  vendors: Record<string, { name: string, sources: CompareSource[] }>
}

export interface CompareReview {
  lastVerified: string
  periodDays: number
  /** Whole days since `lastVerified`. */
  ageDays: number
  overdue: boolean
  /** Whether today is a day to mail: the day the review falls due, then every `REMIND_EVERY_DAYS`. */
  remind: boolean
  /** Every cited source, oldest read first. */
  sources: Array<CompareSource & { vendor: string, ageDays: number }>
}

const DAY_MS = 86_400_000

function daysSince(isoDate: string, now: Date): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate))
    throw new Error(`Not a YYYY-MM-DD date in content/compare/competitors.json: ${isoDate}`)
  const then = Date.parse(`${isoDate}T00:00:00Z`)
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Math.floor((today - then) / DAY_MS)
}

export function compareReview(facts: CompareFacts = competitorsJson as unknown as CompareFacts, now = new Date()): CompareReview {
  const periodDays = REVIEW_PERIOD_DAYS[facts.reviewEvery as keyof typeof REVIEW_PERIOD_DAYS]
  if (!periodDays)
    throw new Error(`reviewEvery in content/compare/competitors.json must be one of ${Object.keys(REVIEW_PERIOD_DAYS).join(', ')}, not ${facts.reviewEvery}`)
  const ageDays = daysSince(facts.lastVerified, now)
  const overdue = ageDays >= periodDays
  const sources = Object.entries(facts.vendors)
    .flatMap(([, vendor]) => vendor.sources.map(source => ({ ...source, vendor: vendor.name, ageDays: daysSince(source.read, now) })))
    .sort((a, b) => b.ageDays - a.ageDays || a.vendor.localeCompare(b.vendor) || a.id.localeCompare(b.id))
  return { lastVerified: facts.lastVerified, periodDays, ageDays, overdue, remind: overdue && (ageDays - periodDays) % REMIND_EVERY_DAYS === 0, sources }
}

export function compareReviewMail(review: CompareReview): NotificationPayload {
  const lines = review.sources.map(s => `- ${s.vendor}: ${s.title}, read ${s.read} (${s.ageDays} days ago)\n  ${s.url}`)
  return {
    subject: `MapsHQ comparison pages: competitor facts are ${review.ageDays} days old`,
    body: [
      `The facts on ${siteUrl()}/compare/mapbox and ${siteUrl()}/compare/google were last verified on ${review.lastVerified}, ${review.ageDays} days ago. They are re-verified every ${review.periodDays} days.`,
      `Read each source again, update content/compare/competitors.json (prices, terms, each source's "read" date and "lastVerified"), and have someone other than the editor check every claim against its link.`,
      `Sources, oldest first:\n${lines.join('\n')}`,
      `This reminder repeats every ${REMIND_EVERY_DAYS} days until lastVerified moves forward.`,
    ].join('\n\n'),
    data: { lastVerified: review.lastVerified, ageDays: review.ageDays },
  }
}
