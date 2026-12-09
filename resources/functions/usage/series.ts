/**
 * Shared usage chart data shaping (#133): transforms the `/api/usage` /
 * `GET /v1/usage` report into stat summaries, daily time-series points,
 * per-endpoint bars, and native SVG coordinates so web and native screens
 * always render identical numbers.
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
}

export interface DailySeriesPoint {
  day: string
  requests: number
  sessions: number
}

export interface EndpointBarItem {
  key: 'suggest' | 'retrieve' | 'search' | 'reverse' | 'verify'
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

const ENDPOINT_GROUPS: Array<{ key: EndpointBarItem['key'], label: string, meters: readonly string[] }> = [
  { key: 'suggest', label: 'Suggest', meters: ['suggest_sessions'] },
  { key: 'retrieve', label: 'Retrieve', meters: ['geocode_permanent'] },
  { key: 'search', label: 'Search', meters: ['geocode_requests'] },
  { key: 'reverse', label: 'Reverse', meters: ['reverse_requests'] },
  { key: 'verify', label: 'Verify', meters: ['verify_requests'] },
]

/** Capitalizes a plan key (`pro` -> `Pro`). */
export function formatPlanLabel(plan: string | undefined): string {
  const clean = String(plan || 'free').trim()
  return clean ? clean[0]!.toUpperCase() + clean.slice(1) : 'Free'
}

/** Shapes a `/v1/usage` or `/api/usage?daily=1` response for stats and charts. */
export function shapeUsageOverview(report: UsageReportInput): ShapedUsageOverview {
  const meters = report.meters ?? []
  const reqMeter = meters.find(m => m.meter === 'requests')
  const sesMeter = meters.find(m => m.meter === 'sessions')
  const requests = Number(reqMeter?.used ?? 0)
  const sessions = Number(sesMeter?.used ?? 0)

  let maxPct = 0
  for (const m of meters) {
    if (typeof m.limit === 'number' && m.limit > 0) {
      const pct = Math.min(100, Math.round((Number(m.used ?? 0) / m.limit) * 100))
      if (pct > maxPct)
        maxPct = pct
    }
  }

  const byDay = new Map<string, { requests: number, sessions: number }>()
  const byEndpoint = new Map<string, number>()

  for (const row of report.daily ?? []) {
    const day = String(row.day).slice(0, 10)
    const count = Math.max(0, Number(row.count ?? 0))
    const entry = byDay.get(day) ?? { requests: 0, sessions: 0 }
    if (row.meter === 'suggest_sessions')
      entry.sessions += count
    else
      entry.requests += count
    byDay.set(day, entry)
    byEndpoint.set(row.meter, (byEndpoint.get(row.meter) ?? 0) + count)
  }

  const daily: DailySeriesPoint[] = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([day, counts]) => ({ day, requests: counts.requests, sessions: counts.sessions }))

  const endpoints: EndpointBarItem[] = ENDPOINT_GROUPS.map(g => ({
    key: g.key,
    label: g.label,
    count: g.meters.reduce((sum, m) => sum + (byEndpoint.get(m) ?? 0), 0),
  }))

  const totalDaily = daily.reduce((sum, d) => sum + d.requests + d.sessions, 0)
  const isEmpty = requests === 0 && sessions === 0 && totalDaily === 0

  return {
    planName: formatPlanLabel(report.plan),
    requests,
    sessions,
    quotaPercent: maxPct,
    isEmpty,
    daily,
    endpoints,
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
