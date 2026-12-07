/**
 * How the coverage pages present the report (#128): the words and colours
 * for each level, shared by the table, the legend and the map so the three
 * always agree. The report itself is app/Coverage/report.ts.
 */
import type { ReportLevel } from '~/app/Coverage/report'

export interface LevelInfo {
  label: string
  /** One sentence on what a result at this level gives. */
  description: string
  /** The map fill and the legend swatch. */
  color: string
  /** Utility classes for the level badge. */
  badge: string
}

export const LEVELS: Record<ReportLevel, LevelInfo> = {
  rooftop: {
    label: 'Address points',
    description: 'House numbers resolve to the address point itself.',
    color: '#16a34a',
    badge: 'bg-green-500/10 text-green-700 dark:text-green-400',
  },
  interpolated: {
    label: 'Interpolated addresses',
    description: 'House numbers resolve along an address range or to a parcel, near the address rather than on it.',
    color: '#65a30d',
    badge: 'bg-lime-500/10 text-lime-700 dark:text-lime-400',
  },
  street: {
    label: 'Street level',
    description: 'Streets are searchable; house numbers fall back to the street.',
    color: '#2563eb',
    badge: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
  },
  postcode: {
    label: 'Postcodes only',
    description: 'Postcodes resolve to their area; there are no streets.',
    color: '#7c3aed',
    badge: 'bg-violet-500/10 text-violet-700 dark:text-violet-400',
  },
  place: {
    label: 'Places only',
    description: 'Cities, towns and villages, without streets.',
    color: '#d97706',
    badge: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  },
  not_covered: {
    label: 'Not covered',
    description: 'The live release has no usable data for this country.',
    color: '#9ca3af',
    badge: 'bg-gray-500/10 text-fg-muted',
  },
}

/** The legend's order, best first. */
export const LEVEL_ORDER: ReportLevel[] = ['rooftop', 'interpolated', 'street', 'postcode', 'place', 'not_covered']

/** A level's rank for sorting, best first. */
export function levelRank(level: string): number {
  const i = LEVEL_ORDER.indexOf(level as ReportLevel)
  return i < 0 ? LEVEL_ORDER.length : i
}

export function levelInfo(level: string): LevelInfo {
  return LEVELS[level as ReportLevel] ?? LEVELS.not_covered
}

const numbers = new Intl.NumberFormat('en-US')

/** A count as the table shows it: `—` for zero. */
export function count(n: number): string {
  return n > 0 ? numbers.format(n) : '—'
}

/** An ISO timestamp as a date, `—` when there is none. */
export function day(iso: string | null | undefined): string {
  if (!iso)
    return '—'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** The matrix's group names, as headings. */
export const GROUPS: Record<string, string> = {
  'north-america': 'North America',
  'europe-overture': 'Europe',
  'europe-gap': 'Europe, beyond Overture',
  'other': 'Other',
}
