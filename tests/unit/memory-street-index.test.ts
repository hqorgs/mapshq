import { describe, expect, it } from 'bun:test'
import { MEMORY_INDEX_MAX_DOCUMENTS, MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { streetIndexContract } from '../search/street-index.contract'

streetIndexContract('MemoryStreetIndex', async () => new MemoryStreetIndex())

describe('MemoryStreetIndex size limit (#38)', () => {
  const doc = (i: number) => ({ id: `s${i}`, kind: 'street' as const, name: `Street ${i}`, country: 'FR', locality: [], region: [], postcodes: [], location: { lat: 48.85, lng: 2.35 }, importance: 0.5, cell: 'x' })

  it('refuses a release larger than it can search, naming the engine to use instead', async () => {
    const index = new MemoryStreetIndex(3)
    await index.createRelease('r')
    expect(index.import('r', [doc(1), doc(2), doc(3), doc(4)])).rejects.toThrow('MAPS_ENGINE=typesense')
  })

  it('takes up to its limit, a million documents by default', async () => {
    expect(MEMORY_INDEX_MAX_DOCUMENTS).toBe(1_000_000)
    const index = new MemoryStreetIndex(3)
    await index.createRelease('r')
    expect(await index.import('r', [doc(1), doc(2), doc(3)])).toMatchObject({ imported: 3, failed: 0 })
  })
})
