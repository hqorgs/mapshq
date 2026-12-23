import { describe, expect, it } from 'bun:test'
import { judgeSlowPages, medianMetrics, overBars } from '../perf/web-vitals'

const bars = { lcpMs: 2500, tbtMs: 450, cls: 0.1 }
const load = (tbt: number | undefined, lcp = 900, cls = 0) => ({ 'total-blocking-time': tbt, 'largest-contentful-paint': lcp, 'cumulative-layout-shift': cls })

describe('judging a page over a web-vitals bar (#130)', () => {
  it('passes a page the machine froze under once', () => {
    expect(overBars(load(755), bars)).toEqual(['TBT 755 ms'])
    expect(overBars(medianMetrics([load(755), load(58), load(112)]), bars)).toEqual([])
  })

  it('still fails a page that is slow most of the time', () => {
    expect(overBars(medianMetrics([load(755), load(120), load(610)]), bars)).toEqual(['TBT 610 ms'])
    expect(overBars(medianMetrics([load(50, 3000), load(50, 2900), load(50, 900)]), bars)).toEqual(['LCP 2900 ms'])
    expect(overBars(medianMetrics([load(50, 900, 0.2), load(50, 900, 0.3), load(50, 900, 0)]), bars)).toEqual(['CLS 0.200'])
  })

  it('fails a page whose metric is missing twice, and refuses an even number of loads', () => {
    expect(overBars(medianMetrics([load(undefined), load(undefined), load(40)]), bars)).toEqual(['TBT missing'])
    expect(() => medianMetrics([load(1), load(2)])).toThrow('odd number')
  })

  it('loads again only the pages over a bar, and names the ones still over', async () => {
    const asked: Array<[string[], number]> = []
    const again: Record<string, number[]> = { '/froze': [40, 60], '/slow': [700, 90] }
    const verdicts = await judgeSlowPages(
      [{ url: '/fast', metrics: load(20) }, { url: '/froze', metrics: load(773) }, { url: '/slow', metrics: load(500) }],
      () => bars,
      async (urls, n) => {
        asked.push([urls, n])
        return urls.map(url => ({ url, metrics: load(again[url]![n - 2]) }))
      },
    )
    expect(asked).toEqual([[['/froze', '/slow'], 2], [['/froze', '/slow'], 3]])
    expect(verdicts.map(v => [v.result.url, v.over])).toEqual([['/froze', []], ['/slow', ['TBT 500 ms']]])
  })

  it('loads nothing again when every page is under its bars', async () => {
    const verdicts = await judgeSlowPages([{ url: '/fast', metrics: load(20) }], () => bars, () => Promise.reject(new Error('not needed')))
    expect(verdicts).toEqual([])
  })
})
