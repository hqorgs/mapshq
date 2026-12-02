import { describe, expect, it } from 'bun:test'
import { forbiddenFieldsIn, redactQuery, truncateIp } from '../../../app/Support/privacy'

describe('query privacy (#112)', () => {
  it('stores a keyed hash, the length and the token shape, never the text', () => {
    const r = redactQuery('  1600 Pennsylvania Ave NW, Washington  ', 'k1')
    expect(r).toEqual({ hash: expect.stringMatching(/^[0-9a-f]{16}$/), length: 36, shape: 'naaaa' })
    expect(JSON.stringify(r).toLowerCase()).not.toContain('pennsylvania')
  })

  it('hashes the folded query, so case and accents count as the same query', () => {
    expect(redactQuery('Hauptstraße 12', 'k').hash).toBe(redactQuery('HAUPTSTRASSE 12', 'k').hash)
    expect(redactQuery('a', 'k1').hash).not.toBe(redactQuery('a', 'k2').hash)
    expect(redactQuery('12b rue', 'k').shape).toBe('ma')
    expect(() => redactQuery('x', '')).toThrow()
  })

  it('truncates IPv4 to /24 and IPv6 to /48', () => {
    expect(truncateIp('203.0.113.77')).toBe('203.0.113.0')
    expect(truncateIp('2001:db8:85a3:8d3:1319:8a2e:370:7348')).toBe('2001:db8:85a3::')
    expect(truncateIp('2001:db8::1')).toBe('2001:db8:0::')
    expect(truncateIp('::1')).toBe('0:0:0::')
    expect(truncateIp('999.1.1.1')).toBeNull()
    expect(truncateIp('not an ip')).toBeNull()
    expect(truncateIp(null)).toBeNull()
  })

  it('finds forbidden fields anywhere in a record', () => {
    expect(forbiddenFieldsIn({ route: '/v1/suggest', query: { hash: 'x' }, meta: { ip: '1.2.3.4', ok: 1 } })).toEqual(['query', 'meta.ip'])
    expect(forbiddenFieldsIn({ route: '/v1/suggest', q_hash: 'x', q_len: 3 })).toEqual([])
  })
})
