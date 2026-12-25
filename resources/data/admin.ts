/** Formatting shared by the admin pipeline pages (#126). */

const numbers = new Intl.NumberFormat('en-US')

export function count(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : numbers.format(n)
}

export function bytes(n: number): string {
  if (n < 1024)
    return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = n / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`
}

export function duration(seconds: number | null): string {
  if (seconds === null)
    return '—'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return h ? `${h} h ${m} min` : m ? `${m} min ${s} s` : `${s} s`
}

export function when(iso: string | null | undefined): string {
  if (!iso)
    return '—'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/** A signed change as a percentage, `—` without one. */
export function change(fraction: number | null): string {
  if (fraction === null)
    return '—'
  const pct = fraction * 100
  return `${pct > 0 ? '+' : ''}${pct.toFixed(Math.abs(pct) < 10 ? 2 : 1)}%`
}

const STATUS_BADGES: Record<string, string> = {
  published: 'bg-green-500/10 text-green-700 dark:text-green-400',
  failed: 'bg-red-500/10 text-red-700 dark:text-red-400',
  rolled_back: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  approved: 'bg-green-500/10 text-green-700 dark:text-green-400',
  conditional: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
  blocked: 'bg-red-500/10 text-red-700 dark:text-red-400',
  done: 'bg-green-500/10 text-green-700 dark:text-green-400',
  running: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
}

/** Utility classes for a build, source or step status badge. */
export function badge(status: string): string {
  return STATUS_BADGES[status] ?? 'bg-gray-500/10 text-fg-muted'
}

/** The order build steps run in, for the step timeline. */
export const STEP_ORDER = ['staging', 'normalizing', 'conflating', 'localities', 'clustering', 'postcodes', 'ranges', 'businesses', 'addresses', 'emitting', 'gating']
