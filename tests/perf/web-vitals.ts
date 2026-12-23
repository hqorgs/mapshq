/** One page's web vitals, as Lighthouse names them; a metric it could not read is undefined. */
export type Metrics = Record<string, number | undefined>

export interface VitalsBars { lcpMs: number, tbtMs: number, cls: number }

/** What is over its bar, worded for the failure message. A missing metric counts as over. */
export function overBars(metrics: Metrics, bars: VitalsBars): string[] {
  const lcp = metrics['largest-contentful-paint']
  const tbt = metrics['total-blocking-time']
  const cls = metrics['cumulative-layout-shift']
  return [
    lcp === undefined || lcp > bars.lcpMs ? `LCP ${lcp === undefined ? 'missing' : `${Math.round(lcp)} ms`}` : '',
    tbt === undefined || tbt > bars.tbtMs ? `TBT ${tbt === undefined ? 'missing' : `${Math.round(tbt)} ms`}` : '',
    cls === undefined || cls > bars.cls ? `CLS ${cls === undefined ? 'missing' : cls.toFixed(3)}` : '',
  ].filter(Boolean)
}

/**
 * The middle value of each metric over an odd number of loads of one page. A
 * load that could not read a metric counts as the slowest, so missing twice
 * out of three is missing.
 */
export function medianMetrics(loads: readonly Metrics[]): Metrics {
  if (loads.length % 2 === 0)
    throw new TypeError('A median needs an odd number of loads')
  const names = new Set(loads.flatMap(load => Object.keys(load)))
  return Object.fromEntries([...names].map((name) => {
    const sorted = loads.map(load => load[name] ?? Number.POSITIVE_INFINITY).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    const middle = sorted[(sorted.length - 1) / 2]!
    return [name, middle === Number.POSITIVE_INFINITY ? undefined : middle]
  }))
}

export interface Audited { url: string, metrics: Metrics }

export interface Verdict<T extends Audited> { result: T, loads: Metrics[], over: string[] }

/**
 * The pages whose first load was over a bar, each judged on the middle of
 * three loads. A shared CI machine can freeze for half a second during one
 * load: that alone does not fail a page, and a slow page still fails.
 */
export async function judgeSlowPages<T extends Audited>(
  first: readonly T[],
  barsFor: (url: string) => VitalsBars,
  auditAgain: (urls: string[], load: 2 | 3) => Promise<readonly Audited[]>,
): Promise<Verdict<T>[]> {
  const suspects = first.filter(result => overBars(result.metrics, barsFor(result.url)).length)
  if (!suspects.length)
    return []
  const urls = suspects.map(result => result.url)
  const again = [await auditAgain(urls, 2), await auditAgain(urls, 3)]
  return suspects.map((result) => {
    const loads = [result.metrics, ...again.map(audited => audited.find(other => other.url === result.url)?.metrics ?? {})]
    return { result, loads, over: overBars(medianMetrics(loads), barsFor(result.url)) }
  })
}
