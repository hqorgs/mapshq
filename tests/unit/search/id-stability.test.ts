import { describe, expect, it } from 'bun:test'
import { idStability } from '../../../app/Search/idStability'

const set = (...ids: string[]) => new Set(ids)

describe('id stability (#58)', () => {
  it('counts the older ids the newer release keeps, and the new ones', () => {
    const r = idStability({ streets: set('1', '2', '3', '4'), addresses: set('1:10', '1:12') }, { streets: set('1', '2', '3', '9'), addresses: set('1:10', '1:12', '1:14') })
    expect(r.streets).toEqual({ before: 4, kept: 3, added: 1, share: 0.75 })
    expect(r.addresses).toEqual({ before: 2, kept: 2, added: 1, share: 1 })
  })

  it('treats an empty older release as fully stable', () => {
    expect(idStability({ streets: set(), addresses: set() }, { streets: set('1'), addresses: set() }).streets.share).toBe(1)
  })
})
