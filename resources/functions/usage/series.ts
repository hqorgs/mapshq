/**
 * Usage chart shaping (#133): the `/api/usage` or `GET /v1/usage` report as
 * stats, days, endpoint bars and SVG coordinates. The web overview and the
 * native one add up days with the same `dailyTotals`, so they show the same
 * numbers.
 */

export type UsagePeriodOption = 'this_period' | 'last_period' | 'last_30_days'

export interface UsageMeterInput {
  meter: string
  used: number
  limit: number | null
}

export interface DailyUsageInput {
  day: string
  meter: string
  count: number
}

export interface UsageReportInput {
  plan?: string
  status?: string
  period?: { key: string, start: string, end: string }
  meters?: UsageMeterInput[]
  daily?: DailyUsageInput[]
  /** The days `daily` covers, when the request set them. */
  range?: { from: string, to: string }
}

export interface DailySeriesPoint {
  day: string
  requests: number
  sessions: number
}

export interface EndpointBarItem {
  key: 'suggest' | 'search' | 'reverse' | 'verify' | 'permanent' | 'other'
  label: string
  count: number
}

export interface ShapedUsageOverview {
  planName: string
  requests: number
  sessions: number
  quotaPercent: number
  isEmpty: boolean
  daily: DailySeriesPoint[]
  endpoints: EndpointBarItem[]
}

export interface SvgBarRect {
  key: string
  label: string
  count: number
  x: number
  y: number
  width: number
  height: number
}

/**
 * The endpoint meters billed as sessions; a test keeps this equal to
 * `BILLING_METER_OF` (app/Billing/meter.ts), which a client bundle cannot import.
 */
export const SESSION_METERS: readonly string[] = ['suggest_sessions', 'navigation']

/** A retrieve ends the session its suggests opened, so the two are one unit. */
const ENDPOINT_GROUPS: ReadonlyArray<{ key: EndpointBarItem['key'], label: string, meter: string }> = [
  { key: 'suggest', label: 'Suggest + retrieve', meter: 'suggest_sessions' },
  { key: 'search', label: 'Search', meter: 'geocode_requests' },
  { key: 'reverse', label: 'Reverse', meter: 'reverse_requests' },
  { key: 'verify', label: 'Verify', meter: 'verify_requests' },
  { key: 'permanent', label: 'Permanent', meter: 'geocode_permanent' },
]

const DAY_MS = 86_400_000

/** The query a period choice stands for on `/api/usage`. */
export function usagePeriodQuery(period: UsagePeriodOption, now = new Date()): Record<string, string> {
  if (period === 'last_period')
    return { daily: '1', period: 'previous' }
  if (period === 'last_30_days')
    return { daily: '1', from: new Date(now.getTime() - 29 * DAY_MS).toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) }
  return { daily: '1' }
}

/** Sessions, and the requests of every other endpoint, per day with any use. */
export function dailyTotals(rows: readonly DailyUsageInput[], sessionMeters: readonly string[] = SESSION_METERS): DailySeriesPoint[] {
  const days = new Map<string, DailySeriesPoint>()
  for (const row of rows) {
    const day = days.get(row.day) ?? { day: row.day, requests: 0, sessions: 0 }
    if (sessionMeters.includes(row.meter))
      day.sessions += Number(row.count)
    else
      day.requests += Number(row.count)
    days.set(row.day, day)
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
}

/** The same days with the quiet ones between `from` and `to` filled in, so a chart's x axis is time. */
export function everyDay(points: readonly DailySeriesPoint[], from: string, to: string): DailySeriesPoint[] {
  const known = new Map(points.map(p => [p.day, p]))
  const days: DailySeriesPoint[] = []
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS) {
    const day = new Date(at).toISOString().slice(0, 10)
    days.push(known.get(day) ?? { day, requests: 0, sessions: 0 })
  }
  return days
}

/** The days a report's chart covers: its own range, else its period up to today. */
function coveredDays(report: UsageReportInput, now: Date): { from: string, to: string } | null {
  if (report.range)
    return report.range
  if (!report.period)
    return null
  const last = Math.min(Date.parse(report.period.end) - 1, now.getTime())
  return { from: report.period.start.slice(0, 10), to: new Date(last).toISOString().slice(0, 10) }
}

/** Capitalizes a plan key (`pro` -> `Pro`). */
export function formatPlanLabel(plan: string | undefined): string {
  const clean = String(plan || 'free').trim()
  return clean ? clean[0]!.toUpperCase() + clean.slice(1) : 'Free'
}

/**
 * Shapes a `daily=1` report. The totals are the billing meters', the numbers
 * quotas decide on; over a chosen range, which has no meters of its own, they
 * are the days added up. The quota is always the period's.
 */
export function shapeUsageOverview(report: UsageReportInput, now = new Date()): ShapedUsageOverview {
  const meters = report.meters ?? []
  const rows = report.daily ?? []
  const units = (test: (meter: string) => boolean): number => rows.filter(r => test(r.meter)).reduce((sum, r) => sum + Number(r.count), 0)
  const used = (meter: string): number => Number(meters.find(m => m.meter === meter)?.used ?? 0)

  const requests = report.range ? units(m => !SESSION_METERS.includes(m) && m !== 'geocode_permanent') : used('requests')
  const sessions = report.range ? units(m => SESSION_METERS.includes(m)) : used('sessions')
  const quotaPercent = meters.reduce((most, m) => m.limit ? Math.max(most, Math.min(100, Math.round(Number(m.used) / m.limit * 100))) : most, 0)

  const covered = coveredDays(report, now)
  const totals = dailyTotals(rows)
  const grouped = ENDPOINT_GROUPS.map(g => g.meter)

  return {
    planName: formatPlanLabel(report.plan),
    requests,
    sessions,
    quotaPercent,
    isEmpty: requests === 0 && sessions === 0 && units(() => true) === 0,
    daily: covered ? everyDay(totals, covered.from, covered.to) : totals,
    endpoints: [
      ...ENDPOINT_GROUPS.map(g => ({ key: g.key, label: g.label, count: units(m => m === g.meter) })),
      { key: 'other', label: 'Other', count: units(m => !grouped.includes(m)) },
    ],
  }
}

/** Builds an SVG `<path d="...">` string for a numeric series. */
export function buildLinePath(values: readonly number[], width = 480, height = 140, pad = 12): string {
  if (values.length === 0)
    return ''
  const maxVal = Math.max(1, ...values)
  const plotW = Math.max(1, width - pad * 2)
  const plotH = Math.max(1, height - pad * 2)
  const stepX = values.length > 1 ? plotW / (values.length - 1) : 0

  return values.map((v, idx) => {
    const x = Math.round((pad + idx * stepX) * 10) / 10
    const y = Math.round((pad + plotH - (Math.max(0, v) / maxVal) * plotH) * 10) / 10
    return `${idx === 0 ? 'M' : 'L'}${x} ${y}`
  }).join(' ')
}

/** Computes SVG `<rect>` geometry for the per-endpoint bar chart. */
export function buildEndpointBars(endpoints: readonly EndpointBarItem[], width = 480, height = 140, pad = 12): SvgBarRect[] {
  if (endpoints.length === 0)
    return []
  const maxVal = Math.max(1, ...endpoints.map(e => e.count))
  const plotW = Math.max(1, width - pad * 2)
  const plotH = Math.max(1, height - pad * 2)
  const slotW = plotW / endpoints.length
  const barW = Math.max(8, Math.round(slotW * 0.6))

  return endpoints.map((e, idx) => {
    const barH = Math.max(e.count > 0 ? 4 : 0, Math.round((e.count / maxVal) * plotH))
    const x = Math.round(pad + idx * slotW + (slotW - barW) / 2)
    const y = Math.round(pad + plotH - barH)
    return {
      key: e.key,
      label: e.label,
      count: e.count,
      x,
      y,
      width: barW,
      height: barH,
    }
  })
}
