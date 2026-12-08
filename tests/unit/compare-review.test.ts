import type { CompareFacts } from '../../app/Compare/review'
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compareReview, compareReviewMail, REMIND_EVERY_DAYS } from '../../app/Compare/review'

/**
 * The comparison pages' quarterly re-verification (#117): due a quarter after
 * `lastVerified`, mailed that day and weekly after, listing every cited
 * source oldest first.
 */

const facts = (over: Partial<CompareFacts> = {}): CompareFacts => ({
  lastVerified: '2026-12-01',
  reviewEvery: 'quarter',
  vendors: {
    mapbox: { name: 'Mapbox', sources: [{ id: 'mb-pricing', title: 'Mapbox pricing', url: 'https://www.mapbox.com/pricing', read: '2026-12-01' }] },
    google: { name: 'Google', sources: [{ id: 'g-pricing', title: 'Places pricing', url: 'https://developers.google.com/maps/billing-and-pricing/pricing', read: '2026-11-20' }] },
  },
  ...over,
})

const at = (iso: string): Date => new Date(`${iso}T09:00:00Z`)

describe('comparison facts review (#117)', () => {
  it('is not due within the quarter', () => {
    const review = compareReview(facts(), at('2027-02-28'))
    expect(review).toMatchObject({ periodDays: 91, ageDays: 89, overdue: false, remind: false })
  })

  it('reminds the day it falls due, then weekly while overdue', () => {
    expect(compareReview(facts(), at('2027-03-02'))).toMatchObject({ ageDays: 91, overdue: true, remind: true })
    expect(compareReview(facts(), at('2027-03-03')).remind).toBe(false)
    expect(compareReview(facts(), at('2027-03-09'))).toMatchObject({ ageDays: 91 + REMIND_EVERY_DAYS, remind: true })
    // Re-verified: the clock restarts.
    expect(compareReview(facts({ lastVerified: '2027-03-05' }), at('2027-03-09'))).toMatchObject({ overdue: false, remind: false })
  })

  it('lists every source, oldest read first', () => {
    const review = compareReview(facts(), at('2027-03-02'))
    expect(review.sources.map(s => [s.vendor, s.id, s.ageDays])).toEqual([['Google', 'g-pricing', 102], ['Mapbox', 'mb-pricing', 91]])
    const mail = compareReviewMail(review)
    expect(mail.subject).toBe('MapsHQ comparison pages: competitor facts are 91 days old')
    expect(mail.body).toContain('last verified on 2026-12-01')
    expect(mail.body).toContain('- Google: Places pricing, read 2026-11-20 (102 days ago)\n  https://developers.google.com/maps/billing-and-pricing/pricing')
    expect(mail.body.indexOf('Google')).toBeLessThan(mail.body.indexOf('Mapbox'))
  })

  it('refuses a period or date it cannot read', () => {
    expect(() => compareReview(facts({ reviewEvery: 'fortnight' }), at('2027-01-01'))).toThrow('reviewEvery')
    expect(() => compareReview(facts({ lastVerified: '1 Dec 2026' }), at('2027-01-01'))).toThrow('YYYY-MM-DD')
  })

  it('reads the shipped facts file', () => {
    const review = compareReview(undefined, at('2026-12-08'))
    expect(review.periodDays).toBe(91)
    expect(review.sources.length).toBeGreaterThan(4)
    expect(review.sources.every(s => /^https:\/\//.test(s.url))).toBe(true)
  })

  it('runs daily from the scheduler', () => {
    const scheduler = readFileSync(join(import.meta.dir, '../../app/Scheduler.ts'), 'utf8')
    expect(scheduler).toContain('schedule.job(\'RemindCompareReviewJob\').dailyAt(')
  })
})
