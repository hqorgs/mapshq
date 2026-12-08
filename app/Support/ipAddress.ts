/**
 * IP addresses for the IP geolocation API (#157): parsing, the canonical
 * text form, and the special-purpose ranges that have no location.
 *
 * Addresses are kept as a `bigint` with their family, so IPv4 and IPv6 share
 * one code path. An IPv4 address written inside IPv6 (`::ffff:8.8.8.8`, the
 * NAT64 prefix `64:ff9b::8.8.8.8`, or 6to4 `2002:0808:0808::`) is located as
 * the IPv4 address it carries, since that is the network it reaches.
 *
 * The special-purpose ranges are IANA's IPv4 and IPv6 Special-Purpose
 * Address Registries (RFC 6890 and its updates), plus everything in IPv6
 * outside global unicast `2000::/3`, which IANA has not allocated.
 */

export type IpFamily = 4 | 6

export interface IpAddress {
  family: IpFamily
  value: bigint
}

const IPV4_MAX = (1n << 32n) - 1n
const IPV6_MAX = (1n << 128n) - 1n

/** A dotted quad, or null. Leading zeros are refused: `010.0.0.1` reads as octal in some tools. */
function parseIpv4(text: string): bigint | null {
  const parts = text.split('.')
  if (parts.length !== 4)
    return null
  let value = 0n
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part))
      return null
    const n = Number(part)
    if (n > 255)
      return null
    value = (value << 8n) | BigInt(n)
  }
  return value
}

/** RFC 4291 text: hex groups, at most one `::`, an optional trailing dotted quad. */
function parseIpv6(text: string): bigint | null {
  if (!/^[\da-f:.]+$/i.test(text) || text.includes(':::'))
    return null
  let groups: string[]
  let tail: bigint | null = null
  let tailGroups = 0
  let body = text
  const lastColon = text.lastIndexOf(':')
  if (text.includes('.')) {
    tail = parseIpv4(text.slice(lastColon + 1))
    if (tail === null)
      return null
    tailGroups = 2
    body = text.slice(0, lastColon + 1)
    if (body.endsWith(':') && !body.endsWith('::'))
      body = body.slice(0, -1)
  }
  const halves = body.split('::')
  if (halves.length > 2)
    return null
  const split = (s: string): string[] | null => {
    if (s === '')
      return []
    const out = s.split(':')
    return out.every(g => /^[\da-f]{1,4}$/i.test(g)) ? out : null
  }
  const head = split(halves[0]!)
  const rest = halves.length === 2 ? split(halves[1]!) : []
  if (!head || !rest)
    return null
  const total = 8 - tailGroups
  if (halves.length === 2) {
    const missing = total - head.length - rest.length
    if (missing < 1)
      return null
    groups = [...head, ...Array.from({ length: missing }, () => '0'), ...rest]
  }
  else {
    if (head.length !== total)
      return null
    groups = head
  }
  let value = 0n
  for (const g of groups)
    value = (value << 16n) | BigInt(Number.parseInt(g, 16))
  if (tail !== null)
    value = (value << 32n) | tail
  return value
}

/** An IPv4 or IPv6 address, or null when `text` is neither. Zone ids (`fe80::1%en0`) and prefixes are refused. */
export function parseIp(text: string): IpAddress | null {
  let trimmed = text.trim()
  // URL form, `[2001:db8::1]`: both brackets or neither.
  if (trimmed.startsWith('[') || trimmed.endsWith(']')) {
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']'))
      return null
    trimmed = trimmed.slice(1, -1)
    if (!trimmed.includes(':'))
      return null
  }
  // The longest form is 45 characters: six groups of four and a dotted quad.
  if (!trimmed || trimmed.length > 45)
    return null
  if (trimmed.includes(':')) {
    const value = parseIpv6(trimmed)
    return value === null ? null : { family: 6, value }
  }
  const value = parseIpv4(trimmed)
  return value === null ? null : { family: 4, value }
}

export function formatIpv4(value: bigint): string {
  return [24n, 16n, 8n, 0n].map(shift => String((value >> shift) & 255n)).join('.')
}

/**
 * RFC 5952 text: lower case, no leading zeros, the longest run of two or more
 * zero groups as `::` (the first when two tie), and an IPv4-mapped address
 * with its dotted quad (`::ffff:192.0.2.1`, §5).
 */
export function formatIpv6(value: bigint): string {
  if (value >> 32n === 0xFFFFn)
    return `::ffff:${formatIpv4(value & IPV4_MAX)}`
  const groups = Array.from({ length: 8 }, (_, i) => Number((value >> BigInt((7 - i) * 16)) & 0xFFFFn))
  let bestStart = -1
  let bestLen = 1
  for (let i = 0; i < 8;) {
    if (groups[i] !== 0) {
      i++
      continue
    }
    let j = i
    while (j < 8 && groups[j] === 0)
      j++
    if (j - i > bestLen) {
      bestStart = i
      bestLen = j - i
    }
    i = j
  }
  const hex = groups.map(g => g.toString(16))
  if (bestStart < 0)
    return hex.join(':')
  return `${hex.slice(0, bestStart).join(':')}::${hex.slice(bestStart + bestLen).join(':')}`
}

export function formatIp(ip: IpAddress): string {
  return ip.family === 4 ? formatIpv4(ip.value) : formatIpv6(ip.value)
}

/** The 16 bytes of an IPv6 address, big-endian: the key order of the lookup tables. */
export function ipv6Bytes(value: bigint): Uint8Array {
  const out = new Uint8Array(16)
  let v = value
  for (let i = 15; i >= 0; i--) {
    out[i] = Number(v & 0xFFn)
    v >>= 8n
  }
  return out
}

export function ipv6FromBytes(bytes: Uint8Array): bigint {
  let v = 0n
  for (const b of bytes)
    v = (v << 8n) | BigInt(b)
  return v
}

interface Block { family: IpFamily, start: bigint, end: bigint, name: string }

function cidr(text: string, name: string): Block {
  const [address, bits] = text.split('/')
  const ip = parseIp(address!)
  if (!ip)
    throw new Error(`bad special-purpose block ${text}`)
  const width = ip.family === 4 ? 32n : 128n
  const host = width - BigInt(Number(bits))
  const mask = (1n << host) - 1n
  return { family: ip.family, start: ip.value & ~mask & (ip.family === 4 ? IPV4_MAX : IPV6_MAX), end: ip.value | mask, name }
}

/** IANA IPv4 Special-Purpose Address Registry, and multicast and the reserved class E. */
const SPECIAL_V4: Block[] = [
  cidr('0.0.0.0/8', 'this network (RFC 791)'),
  cidr('10.0.0.0/8', 'private use (RFC 1918)'),
  cidr('100.64.0.0/10', 'shared address space for carrier-grade NAT (RFC 6598)'),
  cidr('127.0.0.0/8', 'loopback (RFC 1122)'),
  cidr('169.254.0.0/16', 'link local (RFC 3927)'),
  cidr('172.16.0.0/12', 'private use (RFC 1918)'),
  cidr('192.0.0.0/24', 'IETF protocol assignments (RFC 6890)'),
  cidr('192.0.2.0/24', 'documentation, TEST-NET-1 (RFC 5737)'),
  cidr('192.31.196.0/24', 'AS112 service (RFC 7535)'),
  cidr('192.52.193.0/24', 'AMT (RFC 7450)'),
  cidr('192.88.99.0/24', 'deprecated 6to4 relay anycast (RFC 7526)'),
  cidr('192.168.0.0/16', 'private use (RFC 1918)'),
  cidr('192.175.48.0/24', 'direct delegation AS112 service (RFC 7534)'),
  cidr('198.18.0.0/15', 'benchmarking (RFC 2544)'),
  cidr('198.51.100.0/24', 'documentation, TEST-NET-2 (RFC 5737)'),
  cidr('203.0.113.0/24', 'documentation, TEST-NET-3 (RFC 5737)'),
  cidr('224.0.0.0/4', 'multicast (RFC 5771)'),
  cidr('240.0.0.0/4', 'reserved (RFC 1112)'),
]

/** IANA IPv6 Special-Purpose Address Registry. The forms that carry IPv4 are mapped before this is read. */
const SPECIAL_V6: Block[] = [
  cidr('::/128', 'unspecified address (RFC 4291)'),
  cidr('::1/128', 'loopback (RFC 4291)'),
  cidr('64:ff9b:1::/48', 'local-use IPv4/IPv6 translation (RFC 8215)'),
  cidr('100::/64', 'discard-only (RFC 6666)'),
  cidr('2001::/23', 'IETF protocol assignments, Teredo included (RFC 2928)'),
  cidr('2001:db8::/32', 'documentation (RFC 3849)'),
  cidr('3fff::/20', 'documentation (RFC 9637)'),
  cidr('5f00::/16', 'segment routing SIDs (RFC 9602)'),
  cidr('fc00::/7', 'unique local (RFC 4193)'),
  cidr('fe80::/10', 'link-local unicast (RFC 4291)'),
  cidr('ff00::/8', 'multicast (RFC 4291)'),
]

const GLOBAL_UNICAST = cidr('2000::/3', 'global unicast')

/**
 * Why `ip` has no location (a private, documentation or otherwise special
 * range), or null when it is a public address that may be located.
 */
export function specialPurpose(ip: IpAddress): string | null {
  const blocks = ip.family === 4 ? SPECIAL_V4 : SPECIAL_V6
  for (const block of blocks) {
    if (ip.value >= block.start && ip.value <= block.end)
      return block.name
  }
  if (ip.family === 6 && (ip.value < GLOBAL_UNICAST.start || ip.value > GLOBAL_UNICAST.end))
    return 'not allocated for global unicast (outside 2000::/3)'
  return null
}

const V4_MAPPED = cidr('::ffff:0:0/96', 'IPv4-mapped')
const NAT64 = cidr('64:ff9b::/96', 'NAT64 well-known prefix')
const SIX_TO_FOUR = cidr('2002::/16', '6to4')

/**
 * The address to locate: an IPv4 address carried in IPv6 (mapped, NAT64 or
 * 6to4) becomes that IPv4 address; anything else is returned as it is.
 */
export function locatable(ip: IpAddress): IpAddress {
  if (ip.family !== 6)
    return ip
  if ((ip.value >= V4_MAPPED.start && ip.value <= V4_MAPPED.end) || (ip.value >= NAT64.start && ip.value <= NAT64.end))
    return { family: 4, value: ip.value & IPV4_MAX }
  if (ip.value >= SIX_TO_FOUR.start && ip.value <= SIX_TO_FOUR.end)
    return { family: 4, value: (ip.value >> 80n) & IPV4_MAX }
  return ip
}
