import { describe, expect, it } from 'bun:test'
import { formatIp, ipv6Bytes, ipv6FromBytes, locatable, parseIp, specialPurpose } from '../../../app/Support/ipAddress'

const ip = (text: string) => {
  const parsed = parseIp(text)
  if (!parsed)
    throw new Error(`${text} did not parse`)
  return parsed
}

describe('parseIp (#157)', () => {
  it('reads IPv4 dotted quads', () => {
    expect(parseIp('8.8.8.8')).toEqual({ family: 4, value: 0x08080808n })
    expect(parseIp('0.0.0.0')).toEqual({ family: 4, value: 0n })
    expect(parseIp('255.255.255.255')).toEqual({ family: 4, value: 0xFFFFFFFFn })
    expect(parseIp(' 1.2.3.4 ')).toEqual({ family: 4, value: 0x01020304n })
  })

  it('refuses malformed IPv4, and leading zeros some tools read as octal', () => {
    for (const bad of ['', '1.2.3', '1.2.3.4.5', '256.1.1.1', '010.0.0.1', '1.2.3.-4', '1.2.3.4/24', '0x7f.0.0.1', '1.2.3.4 5'])
      expect([bad, parseIp(bad)]).toEqual([bad, null])
  })

  it('reads every RFC 4291 IPv6 form', () => {
    expect(ip('2001:4860:4860::8888').value).toBe(0x20014860486000000000000000008888n)
    expect(ip('2001:4860:4860:0:0:0:0:8888').value).toBe(ip('2001:4860:4860::8888').value)
    expect(ip('::').value).toBe(0n)
    expect(ip('::1').value).toBe(1n)
    expect(ip('1::').value).toBe(1n << 112n)
    expect(ip('::ffff:8.8.8.8').value).toBe(0xFFFF08080808n)
    expect(ip('64:ff9b::1.2.3.4').value).toBe((0x64FF9Bn << 96n) | 0x01020304n)
    expect(ip('ABCD::EF').value).toBe(ip('abcd::ef').value)
    expect(ip('[2001:db8::1]')).toEqual(ip('2001:db8::1'))
    expect(ip('[ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255]').value).toBe((1n << 128n) - 1n)
  })

  it('refuses malformed IPv6, zone ids, prefixes and stray brackets', () => {
    for (const bad of ['1:2:3:4:5:6:7:8:9', '1::2::3', ':::', '12345::', 'g::1', 'fe80::1%en0', '2001:db8::/32', '1:2:3:4:5:6:7::8:9', '[::1', '::1]', '[8.8.8.8]', '::ffff:1.2.3', '1:2:3:4:5:6:7:1.2.3.4'])
      expect([bad, parseIp(bad)]).toEqual([bad, null])
  })
})

describe('formatIp', () => {
  it('writes RFC 5952 text', () => {
    expect(formatIp(ip('8.8.8.8'))).toBe('8.8.8.8')
    expect(formatIp(ip('2001:0DB8:0000:0000:0000:0000:0000:0001'))).toBe('2001:db8::1')
    expect(formatIp(ip('2001:db8:0:1:1:1:1:1'))).toBe('2001:db8:0:1:1:1:1:1')
    expect(formatIp(ip('2001:0:0:1:0:0:0:1'))).toBe('2001:0:0:1::1')
    expect(formatIp(ip('2001:db8:0:0:1:0:0:1'))).toBe('2001:db8::1:0:0:1')
    expect(formatIp(ip('::'))).toBe('::')
    expect(formatIp(ip('::ffff:c000:201'))).toBe('::ffff:192.0.2.1')
  })

  it('round-trips through the lookup-table byte form', () => {
    for (const text of ['::', '::1', '2001:4860:4860::8888', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff']) {
      const bytes = ipv6Bytes(ip(text).value)
      expect(bytes).toHaveLength(16)
      expect(ipv6FromBytes(bytes)).toBe(ip(text).value)
    }
  })
})

describe('specialPurpose and locatable', () => {
  it('refuses the IANA special-purpose blocks with the reason', () => {
    expect(specialPurpose(ip('10.1.2.3'))).toContain('private use')
    expect(specialPurpose(ip('192.168.0.1'))).toContain('RFC 1918')
    expect(specialPurpose(ip('100.64.0.1'))).toContain('carrier-grade NAT')
    expect(specialPurpose(ip('127.0.0.1'))).toContain('loopback')
    expect(specialPurpose(ip('203.0.113.9'))).toContain('documentation')
    expect(specialPurpose(ip('224.0.0.1'))).toContain('multicast')
    expect(specialPurpose(ip('255.255.255.255'))).toContain('reserved')
    expect(specialPurpose(ip('::1'))).toContain('loopback')
    expect(specialPurpose(ip('fe80::1'))).toContain('link-local')
    expect(specialPurpose(ip('fd00::1'))).toContain('unique local')
    expect(specialPurpose(ip('2001:db8::1'))).toContain('documentation')
    expect(specialPurpose(ip('2001:0::1'))).toContain('Teredo')
    expect(specialPurpose(ip('4000::1'))).toContain('outside 2000::/3')
  })

  it('passes public addresses, at the edges of the blocks around them', () => {
    for (const text of ['8.8.8.8', '9.255.255.255', '11.0.0.0', '100.63.255.255', '100.128.0.0', '172.15.255.255', '172.32.0.0', '223.255.255.255', '2001:4860:4860::8888', '2a00:1450::1', '2001:200::1'])
      expect([text, specialPurpose(ip(text))]).toEqual([text, null])
  })

  it('locates the IPv4 address an IPv6 address carries', () => {
    expect(locatable(ip('::ffff:8.8.8.8'))).toEqual(ip('8.8.8.8'))
    expect(locatable(ip('64:ff9b::808:808'))).toEqual(ip('8.8.8.8'))
    expect(locatable(ip('2002:808:808::1'))).toEqual(ip('8.8.8.8'))
    expect(locatable(ip('2001:4860:4860::8888'))).toEqual(ip('2001:4860:4860::8888'))
    expect(locatable(ip('8.8.8.8'))).toEqual(ip('8.8.8.8'))
    // A private address inside IPv6 is still private.
    expect(specialPurpose(locatable(ip('::ffff:10.0.0.1')))).toContain('private use')
  })
})
