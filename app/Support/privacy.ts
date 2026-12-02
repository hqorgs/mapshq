/**
 * Privacy rules for request data (#112, docs/privacy/data-inventory.md).
 *
 * End users type their home address into customers' forms, so a query is
 * personal data. It is never stored verbatim: anything that persists a query
 * (request logs, analytics, error reports) stores `redactQuery`'s output,
 * which keeps what tuning and abuse detection need (a keyed hash to count
 * repeats, the length, the shape of each token) and nothing that reads back
 * as an address. IP addresses are used in memory for rate limiting and
 * country defaulting and are truncated by `truncateIp` before any storage.
 */

import { createHmac } from 'node:crypto'
import { foldText } from '../Search/normalize'

export interface RedactedQuery {
  /** HMAC-SHA256 of the folded query under the deployment's key, first 16 hex characters. */
  hash: string
  /** Length of the trimmed query in characters. */
  length: number
  /** One class per token: `n` digits, `a` letters, `m` mixed, `p` punctuation. */
  shape: string
}

/** What a query may be stored as. The key is a deployment secret, so hashes are not reversible by dictionary. */
export function redactQuery(query: string, key: string): RedactedQuery {
  if (!key)
    throw new Error('redactQuery needs a non-empty key (config.config.mapshq.privacy.queryHashKey)')
  const trimmed = query.trim()
  const folded = foldText(trimmed)
  const hash = createHmac('sha256', key).update(folded).digest('hex').slice(0, 16)
  const shape = folded.split(/\s+/).filter(Boolean).map((t) => {
    const digits = /\d/.test(t)
    const letters = /\p{L}/u.test(t)
    return digits && letters ? 'm' : digits ? 'n' : letters ? 'a' : 'p'
  }).join('')
  return { hash, length: [...trimmed].length, shape }
}

/** An IP address with the host part removed: IPv4 to /24, IPv6 to /48. Anything unparseable becomes null. */
export function truncateIp(ip: string | null | undefined): string | null {
  if (!ip)
    return null
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim())
  if (v4) {
    const parts = v4.slice(1, 4).map(Number)
    if (parts.some(p => p > 255) || Number(v4[4]) > 255)
      return null
    return `${parts.join('.')}.0`
  }
  const v6 = ip.trim().toLowerCase()
  if (!/^[0-9a-f:]+$/.test(v6) || !v6.includes(':'))
    return null
  // Expand `::` so the first three groups are known.
  const [head = '', tail] = v6.split('::')
  const headGroups = head ? head.split(':') : []
  const tailGroups = tail === undefined ? [] : tail ? tail.split(':') : []
  if (tail === undefined && headGroups.length !== 8)
    return null
  const groups = [...headGroups, ...Array.from({ length: Math.max(0, 8 - headGroups.length - tailGroups.length) }, () => '0'), ...tailGroups]
  if (groups.length !== 8 || groups.some(g => g.length > 4))
    return null
  return `${groups.slice(0, 3).map(g => g.replace(/^0+(?=.)/, '')).join(':')}::`
}

/**
 * Field names a persisted record must never carry, because they would hold
 * a raw query or an untruncated address. Tests assert log and analytics
 * payloads against this list.
 */
export const FORBIDDEN_FIELDS = ['q', 'query', 'raw_query', 'text', 'address', 'ip', 'ip_address', 'remote_addr'] as const

/** The forbidden fields present in a flat or nested record (dotted paths). */
export function forbiddenFieldsIn(record: unknown, prefix = ''): string[] {
  if (!record || typeof record !== 'object')
    return []
  const found: string[] = []
  for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key
    if ((FORBIDDEN_FIELDS as readonly string[]).includes(key.toLowerCase()))
      found.push(path)
    if (value && typeof value === 'object')
      found.push(...forbiddenFieldsIn(value, path))
  }
  return found
}
