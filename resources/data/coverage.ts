/**
 * How the coverage pages present the report (#128): the words and colours
 * for each level, shared by the table, the legend and the map so the three
 * always agree. The report itself is app/Coverage/report.ts.
 *
 * The words are `coverage.levels.<level>` and `coverage.groups.<group>` in
 * locales/<locale>.yml (#130); the colours are here.
 */
import type { ReportLevel } from '~/app/Coverage/report'
import type { Translator } from '~/app/Support/i18n'

export interface LevelInfo {
  label: string
  /** One sentence on what a result at this level gives. */
  description: string
  /** The map fill and the legend swatch. */
  color: string
  /** Utility classes for the level badge. */
  badge: string
}

/** Each level's map fill and badge; its words are `coverage.levels.<level>`. */
export const LEVELS: Record<ReportLevel, Pick<LevelInfo, 'color' | 'badge'>> = {
  rooftop: { color: '#16a34a', badge: 'bg-green-500/10 text-green-800 dark:text-green-400' },
  interpolated: { color: '#65a30d', badge: 'bg-lime-500/10 text-lime-800 dark:text-lime-400' },
  street: { color: '#2563eb', badge: 'bg-blue-500/10 text-blue-700 dark:text-blue-400' },
  postcode: { color: '#7c3aed', badge: 'bg-violet-500/10 text-violet-700 dark:text-violet-400' },
  place: { color: '#d97706', badge: 'bg-amber-500/10 text-amber-800 dark:text-amber-400' },
  not_covered: { color: '#9ca3af', badge: 'bg-gray-500/10 text-fg-muted' },
}

/** The legend's order, best first. */
export const LEVEL_ORDER: ReportLevel[] = ['rooftop', 'interpolated', 'street', 'postcode', 'place', 'not_covered']

/** A level's rank for sorting, best first. */
export function levelRank(level: string): number {
  const i = LEVEL_ORDER.indexOf(level as ReportLevel)
  return i < 0 ? LEVEL_ORDER.length : i
}

export function levelInfo(level: string, tr: Translator): LevelInfo {
  const known = (level in LEVELS ? level : 'not_covered') as ReportLevel
  return { ...LEVELS[known], label: tr.t(`coverage.levels.${known}.label`), description: tr.t(`coverage.levels.${known}.description`) }
}

/** A count as the table shows it: `—` for zero. */
export function count(n: number, tr: Translator): string {
  return n > 0 ? tr.count(n) : '—'
}

/** The matrix's groups, each named by `coverage.groups.<key>`. */
export const GROUPS: Record<string, string> = {
  'north-america': 'north_america',
  'europe-overture': 'europe',
  'europe-gap': 'europe_gap',
  'asia-pacific': 'asia_pacific',
  'other': 'other',
}

/** A matrix group's heading, or the group as given when the matrix names one this page does not know. */
export function groupName(group: string, tr: Translator): string {
  return GROUPS[group] ? tr.t(`coverage.groups.${GROUPS[group]}`) : group
}
