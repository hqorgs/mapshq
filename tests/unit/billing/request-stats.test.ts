import { describe, expect, it } from 'bun:test'
import { latencyBucket, medianFromBuckets, requestCountry } from '../../../app/Billing/request-stats'
import { LATENCY_BUCKETS_MS, LATENCY_COLUMNS } from '../../../app/Models/RequestStat'

/** The arithmetic behind the overview's median latency and country breakdown (#121). */
describe('request stats (#121)', () => {
  it('has one column per bucket and one for anything slower', () => {
    expect(LATENCY_COLUMNS).toHaveLength(LATENCY_BUCKETS_MS.length + 1)
  })

  it('puts a duration in the first bucket it does not exceed', () => {
    expect(latencyBucket(0)).toBe(0)
    expect(latencyBucket(10)).toBe(0)
    expect(latencyBucket(10.1)).toBe(1)
    expect(latencyBucket(250)).toBe(4)
    expect(latencyBucket(1000)).toBe(6)
    expect(latencyBucket(1001)).toBe(7)
  })

  it('reads the median from bucket counts, interpolated within its bucket', () => {
    expect(medianFromBuckets([0, 0, 0, 0, 0, 0, 0, 0])).toEqual({ ms: null, over: false })
    // Ten requests, all between 10 and 25 ms: the middle one sits halfway.
    expect(medianFromBuckets([0, 10, 0, 0, 0, 0, 0, 0])).toEqual({ ms: 18, over: false })
    // Four fast, six between 50 and 100: the middle (5 of 10) is a sixth of the way into that bucket.
    expect(medianFromBuckets([4, 0, 0, 6, 0, 0, 0, 0]).ms).toBe(58)
    // Most slower than a second: the median is past the last bound.
    expect(medianFromBuckets([1, 0, 0, 0, 0, 0, 0, 5])).toEqual({ ms: 1000, over: true })
  })

  it('takes a country from CF-IPCountry only when it is two letters, and never Tor\'s T1', () => {
    expect(requestCountry('de')).toBe('DE')
    expect(requestCountry(' US ')).toBe('US')
    for (const raw of [null, undefined, '', 'XX', 'T1', 'USA', 'U1', '12'])
      expect(requestCountry(raw)).toBe('XX')
  })
})
