/**
 * Every request the dashboard settings pages and the team switcher send
 * (#125), as plain data, and the one function that sends them.
 *
 * The pages (resources/views/dashboard/settings/*.stx) and
 * resources/components/TeamSwitcher.stx build their requests here, so the
 * method, path and body of each is written once and the tests read the same
 * definitions the browser runs. Nothing here decides who may do what: the
 * routes check every request, and the pages only hide controls a role lacks.
 *
 * MapsHQ's own endpoints are routes/api.ts (`/api/team`, `/api/team/settings`,
 * `/api/account/notifications`). The rest are the framework's: account
 * settings in defaults/routes/auth.ts (`/me`, `/me/password`, `/me/email`,
 * `/me/sessions`, `/me/social-accounts`) and teams in
 * defaults/routes/dashboard.ts (`/api/teams/{id}` and below).
 */

import { withCsrfHeader } from '@stacksjs/browser/composables/csrf'
import { apiMessage } from '../functions/apiRefusal'

export type SettingsMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export interface SettingsRequest {
  method: SettingsMethod
  path: string
  body?: Record<string, unknown>
}

export interface SettingsResponse {
  status: number
  data: any
}

/** An id in a path segment. */
function segment(value: number | string): string {
  return encodeURIComponent(String(value))
}

/**
 * A session id (`bs1:<hex>`, or `access:<n>` for an older sign-in) keeps its
 * colon: a path segment allows one, and the route compares the id verbatim.
 */
function sessionSegment(value: string): string {
  return encodeURIComponent(value).replace(/%3A/gi, ':')
}

export const settingsApi = {
  /** The current team, the member's role and permissions, and every team they are in. */
  teamContext: (): SettingsRequest => ({ method: 'GET', path: '/api/team' }),
  /** Create a new team (`POST /api/teams`), assign the caller as owner, and pin it in `active_team`. */
  createTeam: (name: string): SettingsRequest => ({ method: 'POST', path: '/api/teams', body: { name } }),
  /** Name, default project, early usage warnings, the two-factor rule and the projects. */
  teamSettings: (): SettingsRequest => ({ method: 'GET', path: '/api/team/settings' }),
  updateTeamSettings: (changes: { default_project?: string | null, usage_warnings?: boolean }): SettingsRequest => ({ method: 'PATCH', path: '/api/team/settings', body: { ...changes } }),
  renameTeam: (teamId: number, name: string): SettingsRequest => ({ method: 'PATCH', path: `/api/teams/${segment(teamId)}`, body: { name } }),
  teamPeople: (teamId: number): SettingsRequest => ({ method: 'GET', path: `/api/teams/${segment(teamId)}/people` }),
  transferOwnership: (teamId: number, userId: number, password: string): SettingsRequest => ({ method: 'POST', path: `/api/teams/${segment(teamId)}/transfer-ownership`, body: { user_id: userId, password } }),
  deleteTeam: (teamId: number, name: string, password: string): SettingsRequest => ({ method: 'DELETE', path: `/api/teams/${segment(teamId)}`, body: { name, password } }),
  leaveTeam: (teamId: number): SettingsRequest => ({ method: 'POST', path: `/api/teams/${segment(teamId)}/leave`, body: {} }),
  switchTeam: (teamId: number): SettingsRequest => ({ method: 'POST', path: `/api/teams/${segment(teamId)}/switch`, body: {} }),

  me: (): SettingsRequest => ({ method: 'GET', path: '/me' }),
  updateProfile: (name: string): SettingsRequest => ({ method: 'PATCH', path: '/me', body: { name } }),
  requestEmailChange: (email: string, password: string): SettingsRequest => ({ method: 'POST', path: '/me/email', body: { email, password } }),
  updatePassword: (currentPassword: string, password: string, confirmation: string): SettingsRequest => ({ method: 'PUT', path: '/me/password', body: { current_password: currentPassword, password, password_confirmation: confirmation } }),
  /** Sign this browser out (the session making the request). */
  signOut: (): SettingsRequest => ({ method: 'POST', path: '/logout', body: {} }),
  sessions: (): SettingsRequest => ({ method: 'GET', path: '/me/sessions' }),
  revokeSession: (sessionId: string): SettingsRequest => ({ method: 'DELETE', path: `/me/sessions/${sessionSegment(sessionId)}` }),
  socialAccounts: (): SettingsRequest => ({ method: 'GET', path: '/me/social-accounts' }),
  unlinkSocialAccount: (accountId: number): SettingsRequest => ({ method: 'DELETE', path: `/me/social-accounts/${segment(accountId)}` }),

  notifications: (): SettingsRequest => ({ method: 'GET', path: '/api/account/notifications' }),
  updateNotifications: (notices: Record<string, boolean>): SettingsRequest => ({ method: 'PUT', path: '/api/account/notifications', body: { notices: { ...notices } } }),
}

/**
 * Where a signed-in person goes to connect a provider account to theirs
 * (`SocialRedirectAction`, `intent=link`). The callback lands back on
 * `returnTo` with `?social_linked=<provider>` or `?social_error=<message>`.
 */
export function connectProviderUrl(provider: string, returnTo = '/dashboard/settings/security'): string {
  return `/auth/${segment(provider)}?intent=link&redirect_to=${encodeURIComponent(returnTo)}`
}

/**
 * Send a request with the session cookie, and the CSRF header on a write.
 * A 401 calls `onUnauthorized` (the pages send the person to sign in); a
 * network failure answers status 0 with a message to show.
 */
export async function sendSettingsRequest(request: SettingsRequest, options: { onUnauthorized?: () => void } = {}): Promise<SettingsResponse> {
  try {
    const res = await fetch(request.path, {
      method: request.method,
      credentials: 'same-origin',
      headers: request.method === 'GET'
        ? { Accept: 'application/json' }
        : withCsrfHeader({ 'Content-Type': 'application/json', 'Accept': 'application/json' }),
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    })
    if (res.status === 401)
      options.onUnauthorized?.()
    const data = await res.json().catch(() => ({}))
    return { status: res.status, data }
  }
  catch {
    return { status: 0, data: { message: 'Network error. Please check your connection and try again.' } }
  }
}

/** The message a response carries, or `fallback`. */
export const responseMessage = apiMessage

/** The first message for one field of a 422 (`{ errors: { field: [message] } }`). */
export function fieldError(data: any, field: string): string {
  const messages = data?.errors?.[field]
  return Array.isArray(messages) && messages.length > 0 ? String(messages[0]) : ''
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  billing: 'Billing',
  member: 'Member',
  viewer: 'Viewer',
}

export function roleLabel(role: string | null | undefined): string {
  const key = String(role ?? '')
  return ROLE_LABELS[key] ?? (key ? key[0]!.toUpperCase() + key.slice(1) : '')
}

/** Whether the typed confirmation matches the team's name the way `DeleteTeamAction` compares them. */
export function teamNameMatches(typed: string, name: string): boolean {
  return typed.trim() !== '' && typed.trim() === name.trim()
}

export interface TeamPerson {
  userId: number
  name: string
  email: string
  role: string
  status: string
}

/** The active owners among a team's people (`GET /api/teams/{id}/people` `members`). */
export function activeOwners(members: TeamPerson[]): TeamPerson[] {
  return members.filter(member => member.role === 'owner' && member.status === 'active')
}

/** Who ownership may go to: every other active member. */
export function transferCandidates(members: TeamPerson[], selfUserId: number): TeamPerson[] {
  return members.filter(member => member.status === 'active' && member.userId !== selfUserId)
}

const PROVIDER_LABELS: Record<string, string> = {
  apple: 'Apple',
  bitbucket: 'Bitbucket',
  discord: 'Discord',
  facebook: 'Facebook',
  github: 'GitHub',
  gitlab: 'GitLab',
  google: 'Google',
  linkedin: 'LinkedIn',
  microsoft: 'Microsoft',
  twitter: 'X (Twitter)',
  x: 'X',
}

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider.toLowerCase()] ?? (provider ? provider[0]!.toUpperCase() + provider.slice(1) : provider)
}

/** "Firefox on macOS" from a user agent, for the sessions list. */
export function deviceLabel(userAgent: string | null | undefined): string {
  const ua = String(userAgent ?? '')
  if (!ua)
    return 'Unknown device'
  const browser = /Edg(?:e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\/|FxiOS\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|CriOS\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : ''
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /CrOS/.test(ua)
        ? 'ChromeOS'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : ''
  if (browser && os)
    return `${browser} on ${os}`
  return browser || os || ua.slice(0, 60)
}
