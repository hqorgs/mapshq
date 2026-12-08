/**
 * Two IP range sources merged into one (#157): a lead source, and a fill
 * source that answers where the lead has nothing better.
 *
 * Both inputs are sorted and free of overlaps (the readers check), so the
 * merge is one sweep that holds a single range from each: it cuts the address
 * space at every boundary either source has, asks `choose` which side each
 * piece is answered from, and joins neighbouring pieces with the same answer.
 * Memory stays constant however large the files are.
 */

import type { IpRange, LocationRecord, NetworkRecord } from './readers'

export type Side = 'lead' | 'fill'

export interface Chosen<T> {
  side: Side
  record: T
}

export interface MergedRange<T> {
  start: bigint
  end: bigint
  /** null where neither source has anything. */
  chosen: Chosen<T> | null
}

/** Which source answers a piece both cover; null for neither. */
export type Chooser<T> = (lead: T | null, fill: T | null) => Chosen<T> | null

/**
 * Location: the lead's answer when it names a city. Otherwise the fill's when
 * it names a city and does not contradict the lead's country. Otherwise
 * whichever names a country, the lead first.
 */
export const chooseLocation: Chooser<LocationRecord> = (lead, fill) => {
  if (lead?.city)
    return { side: 'lead', record: lead }
  if (fill?.city && (!lead || lead.country === fill.country))
    return { side: 'fill', record: fill }
  if (lead)
    return { side: 'lead', record: lead }
  if (fill)
    return { side: 'fill', record: fill }
  return null
}

/** Network: the lead's autonomous system, else the fill's. */
export const chooseNetwork: Chooser<NetworkRecord> = (lead, fill) => {
  if (lead)
    return { side: 'lead', record: lead }
  if (fill)
    return { side: 'fill', record: fill }
  return null
}

async function next<T>(it: AsyncIterator<IpRange<T>>): Promise<IpRange<T> | null> {
  const r = await it.next()
  return r.done ? null : r.value
}

/**
 * The merged ranges, in order. Only the space either source mentions is
 * produced; gaps between are left out (the writer stores them as "no data").
 * `same` decides when two neighbouring answers are one.
 */
export async function* mergeRanges<T>(
  lead: AsyncIterable<IpRange<T>>,
  fill: AsyncIterable<IpRange<T>>,
  choose: Chooser<T>,
  same: (a: Chosen<T>, b: Chosen<T>) => boolean,
): AsyncGenerator<MergedRange<T>> {
  const li = lead[Symbol.asyncIterator]()
  const fi = fill[Symbol.asyncIterator]()
  let a = await next(li)
  let b = await next(fi)
  let pending: MergedRange<T> | null = null
  let pos = -1n

  const emit = function* (piece: MergedRange<T>): Generator<MergedRange<T>> {
    if (pending && pending.end + 1n === piece.start && ((pending.chosen === null && piece.chosen === null) || (pending.chosen && piece.chosen && same(pending.chosen, piece.chosen)))) {
      pending.end = piece.end
      return
    }
    if (pending)
      yield pending
    pending = { ...piece }
  }

  while (a || b) {
    // The next piece starts at the earliest point not yet covered.
    const startA = a ? (a.start > pos ? a.start : pos + 1n) : null
    const startB = b ? (b.start > pos ? b.start : pos + 1n) : null
    const start = startA === null ? startB! : startB === null ? startA : (startA < startB ? startA : startB)
    const inA = a !== null && a.start <= start && start <= a.end
    const inB = b !== null && b.start <= start && start <= b.end
    // It ends where either side next changes.
    let end = inA ? a!.end : (a ? a.start - 1n : null) ?? null
    const endB = inB ? b!.end : (b ? b.start - 1n : null)
    if (end === null || (endB !== null && endB < end))
      end = endB!
    const chosen = choose(inA ? a!.record : null, inB ? b!.record : null)
    if (inA || inB)
      yield * emit({ start, end, chosen })
    pos = end
    if (a && a.end <= pos)
      a = await next(li)
    if (b && b.end <= pos)
      b = await next(fi)
  }
  if (pending)
    yield pending
}
