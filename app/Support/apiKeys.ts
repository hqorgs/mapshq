/**
 * MapsHQ's API keys (#70) on the framework's `@stacksjs/auth` keys
 * (stacksjs/stacks#3555): each key belongs to a project, which belongs to a
 * team, and is only ever reached through the requester's team.
 *
 * - **Publishable** keys (`mapshq_pk_`) go in browsers: geocoding and tiles
 *   only, and only from the origins listed on them (#64).
 * - **Secret** keys (`mapshq_sk_`) stay on servers: any scope, optionally
 *   limited to IP ranges.
 * - The database holds a SHA-256 of each key and a hint (its prefix and a
 *   few characters from each end, `mapshq_sk_AbCd…wxYz`); the full key is
 *   returned once, at creation or rotation.
 */

import type { ApiKeyKind, ApiKeyRecord } from '@stacksjs/auth'
import type { TeamAuthRequest } from '@stacksjs/auth'
import { listApiKeys } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { findTeamProject } from './projects'

/** `debug` lets a server see the ranking breakdown on `/v1/suggest` and `/v1/search` with `debug=1` (#124). */
export const KEY_SCOPES = ['geocode', 'verify', 'batch', 'tiles', 'routing', 'datasets', 'datasets:write', 'accounts:manage', 'usage:read', 'debug'] as const
export type KeyScope = typeof KEY_SCOPES[number]

/** What a browser key may do: no verification, batch, usage reads or ranking breakdowns (#64, #124). */
export const PUBLISHABLE_SCOPES: readonly KeyScope[] = ['geocode', 'tiles', 'routing']

/** The owner reference keys use for a project. */
export const projectOwner = (projectId: number) => ({ type: 'Project', id: projectId })

/**
 * Whether a key can still authenticate: not revoked and not past its expiry.
 * A rotated key expires when its overlap ends, so it stops counting then.
 */
export function isKeyActive(key: Pick<ApiKeyRecord, 'revokedAt' | 'expiresAt'>, at: Date = new Date()): boolean {
  return !key.revokedAt && (!key.expiresAt || key.expiresAt.getTime() > at.getTime())
}

/** The project's keys that count toward `keys.maxPerProject`: the active ones. */
export async function activeKeyCount(projectId: number): Promise<number> {
  return (await listApiKeys(projectOwner(projectId))).filter(key => isKeyActive(key)).length
}

export interface KeyRules {
  kind: ApiKeyKind
  scopes: string[]
  allowedOrigins: string[]
  allowedIps: string[]
}

const IPV4_PART = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const IPV4_RE = new RegExp(`^${IPV4_PART}(?:\\.${IPV4_PART}){3}(?:/(?:3[0-2]|[12]?\\d))?$`)
const IPV6_RE = /^[0-9a-f:]+(?:\/(?:12[0-8]|1[01]\d|[1-9]?\d))?$/i

function validateOrigin(origin: string): void {
  if (origin === '*' || origin === 'null')
    throw new HttpError(422, `Allowed origin "${origin}" is too broad; specify a scheme and host such as https://app.example.com.`)
  // Allow wildcard subdomain prefix like https://*.example.com, never https://*.com
  const normalized = origin.replace(/^(https?:\/\/)\*\./i, '$1sub.')
  let parsed: URL
  try {
    parsed = new URL(normalized)
  }
  catch {
    throw new HttpError(422, `Allowed origin "${origin}" is not a valid URL origin.`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    throw new HttpError(422, `Allowed origin "${origin}" must use http:// or https://.`)
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== ''))
    throw new HttpError(422, `Allowed origin "${origin}" must be an origin without path, query, or credentials.`)
  if (origin.includes('*.') && parsed.hostname.split('.').length < 3)
    throw new HttpError(422, `Wildcard origin "${origin}" must include a domain under the wildcard (e.g. https://*.example.com).`)
}

function validateIpOrCidr(entry: string): void {
  if (IPV4_RE.test(entry))
    return
  if (entry.includes(':') && IPV6_RE.test(entry)) {
    const [addr] = entry.split('/')
    if (addr && !addr.includes(':::') && addr.split(':').length <= 8)
      return
  }
  throw new HttpError(422, `Allowed IP "${entry}" is not a valid IPv4/IPv6 address or CIDR range.`)
}

/** Checks scopes and restrictions against the key kind; throws 422 naming the field. */
export function checkKeyRules(rules: KeyRules): void {
  for (const scope of rules.scopes) {
    if (!(KEY_SCOPES as readonly string[]).includes(scope))
      throw new HttpError(422, `Unknown scope "${scope}"; one of ${KEY_SCOPES.join(', ')}.`)
  }
  if (rules.kind === 'publishable') {
    const extra = rules.scopes.filter(s => !(PUBLISHABLE_SCOPES as readonly string[]).includes(s))
    if (extra.length)
      throw new HttpError(422, `A publishable key cannot have ${extra.join(', ')}: browser keys are limited to ${PUBLISHABLE_SCOPES.join(' and ')}.`)
    if (!rules.allowedOrigins.length)
      throw new HttpError(422, 'A publishable key needs at least one allowed origin.')
    for (const origin of rules.allowedOrigins)
      validateOrigin(origin)
    if (rules.allowedIps.length)
      throw new HttpError(422, 'IP restrictions are for secret keys; a publishable key is restricted by origin.')
  }
  else {
    if (rules.allowedOrigins.length)
      throw new HttpError(422, 'Origin restrictions are for publishable keys; a secret key is restricted by IP.')
    for (const ip of rules.allowedIps)
      validateIpOrCidr(ip)
  }
}

/** A list field from a request body: an array of non-empty strings, or a comma-separated string. */
export function stringList(raw: unknown): string[] {
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' && raw.trim() ? raw.split(',') : []
  return [...new Set(items.map(v => String(v).trim()).filter(Boolean))]
}

/** A key of a project of the requester's team, or 404. */
export async function findTeamKey(request: TeamAuthRequest, projectUuid: string, keyUuid: string): Promise<{ project: Awaited<ReturnType<typeof findTeamProject>>, key: ApiKeyRecord }> {
  const project = await findTeamProject(request, projectUuid)
  const key = (await listApiKeys(projectOwner(project.id as number))).find(k => k.uuid === keyUuid)
  if (!key)
    throw new HttpError(404, 'API key not found.')
  return { project, key }
}

/** A key as the API shows it: never the hash, only the hint. */
export function presentKey(key: ApiKeyRecord) {
  return {
    id: key.uuid,
    name: key.name,
    kind: key.kind,
    prefix: key.prefix,
    hint: key.hint,
    scopes: key.scopes,
    allowedOrigins: key.allowedOrigins,
    allowedIps: key.allowedIps,
    expiresAt: key.expiresAt,
    lastUsedAt: key.lastUsedAt,
    revokedAt: key.revokedAt,
    createdAt: key.createdAt,
  }
}
