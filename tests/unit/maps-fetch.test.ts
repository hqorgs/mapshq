import { describe, expect, it } from 'bun:test'
import { releaseKinds } from '../../app/Commands/MapsFetch'
import { MANIFEST_FILE_KINDS } from '../../app/Data/ArtifactKinds'

describe('maps:fetch --kinds (#6)', () => {
  it('takes the kinds named, or every kind', () => {
    expect(releaseKinds('streets, addr')).toEqual(['streets', 'addr'])
    expect(releaseKinds()).toEqual([...MANIFEST_FILE_KINDS])
  })

  it('refuses a kind no manifest has, by name', () => {
    expect(() => releaseKinds('streets,tier3')).toThrow('unknown kind tier3')
  })
})
