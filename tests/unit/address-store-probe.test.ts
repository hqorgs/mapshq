import type { StreetLookup } from '../../app/Search/AddressStore'
import { describe, expect, it } from 'bun:test'
import { addressStoreProbe } from '../../app/Health/probes'

const ok: StreetLookup = { status: 'ok', release: '2026-12-13.2', streets: [] }
const slow: StreetLookup = { status: 'unavailable', reason: 'timeout', detail: 'no answer within 50 ms' }
const broken: StreetLookup = { status: 'unavailable', reason: 'worker-failed' }

function store(...answers: StreetLookup[]) {
  let asked = 0
  return { open: async () => ({ lookupStreets: async () => answers[Math.min(asked++, answers.length - 1)]! }), asked: () => asked }
}

describe('the address store readiness probe (#68)', () => {
  it('asks again after one slow read instead of taking the box out of service', async () => {
    const s = store(slow, ok)
    expect(await addressStoreProbe(s.open)).toBe('2026-12-13.2')
    expect(s.asked()).toBe(2)
  })

  it('fails when the workers keep not answering, and says so', async () => {
    const s = store(slow)
    await expect(addressStoreProbe(s.open)).rejects.toMatchObject({ reason: 'store-unavailable', message: 'store-unavailable: timeout, no answer within 50 ms' })
    expect(s.asked()).toBe(3)
  })

  it('fails at once for a dead worker or a missing store', async () => {
    const s = store(broken)
    await expect(addressStoreProbe(s.open)).rejects.toMatchObject({ reason: 'store-unavailable' })
    expect(s.asked()).toBe(1)
    await expect(addressStoreProbe(async () => null)).rejects.toMatchObject({ reason: 'store-missing' })
  })
})
