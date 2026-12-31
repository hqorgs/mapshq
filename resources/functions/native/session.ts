/**
 * MapsHQ Studio native session & API wrapper (#132).
 *
 * Delegates keychain persistence and authenticated requests directly to
 * `@stacksjs/stx/native` (`keychainSession` and `nativeApi`, stacksjs/stx#2325)
 * rather than re-implementing storage or auth logic in this repository.
 */

import type { NativeCraft } from '@stacksjs/stx/native/runtime/craft'
import type { KeychainSession, NativeApi, NativeSession } from '@stacksjs/stx/native/session'
import type { UsageReportInput } from '../usage/series'
import { isNativeScreen, keychainSession, nativeApi, NativeApiError, nativeCraft } from '@stacksjs/stx/native/session'
import { usagePeriodQuery } from '../usage/series'

export interface StudioSession extends NativeSession {
  token: string
  email?: string
  name?: string
}

export interface QuickGeocodePrefs {
  hotkey: string
  copyFormat: 'address' | 'latlng' | 'json'
  countryBias: string
  launchAtLogin: boolean
}

export const DEFAULT_QUICK_GEOCODE_PREFS: QuickGeocodePrefs = {
  hotkey: 'cmd+shift+space',
  copyFormat: 'address',
  countryBias: '',
  launchAtLogin: false,
}

const PREFS_KEY = 'mapshq.studio.quick_geocode_prefs'

/** The global shortcut's id in `config/desktop.ts`. */
export const QUICK_GEOCODE_SHORTCUT = 'summon-quick-geocode'

/** Returns the Craft bridge when inside a native screen, or null in tests/web. */
export function getStudioCraft(): NativeCraft | null {
  return isNativeScreen() ? nativeCraft('MapsHQ Studio') : null
}

/**
 * The screen a signed-in person lands on: Studio's `Main` on macOS, the
 * companion app's `Overview` on iOS and Android, which have no `Main`.
 */
export function studioHomeScreen(): 'Main' | 'Overview' {
  return getStudioCraft()?.platform === 'macos' ? 'Main' : 'Overview'
}

/** What the Settings window posts once it has signed the account out. */
export const SIGNED_OUT_MESSAGE = 'mapshq:signed-out'

/** Shared native window configuration for MapsHQ Studio Settings. */
export const SETTINGS_WINDOW_OPTIONS = {
  name: 'settings',
  route: 'Settings',
  title: 'MapsHQ Settings',
  titlebarStyle: 'transparent',
  width: 800,
  height: 560,
  minWidth: 740,
  minHeight: 460,
} as const

/** Opens Settings in a window of its own, or brings the open one forward. */
export async function openStudioSettings(craft: NativeCraft | null = getStudioCraft()): Promise<void> {
  await craft?.desktop?.openWindow({ ...SETTINGS_WINDOW_OPTIONS })
}

/**
 * Prewarms the Settings window off-screen during launch splash when the host
 * supports `desktop.preloadWindow`. Safe no-op on hosts without prewarming.
 */
export async function preloadStudioSettingsWindow(craft: NativeCraft | null = getStudioCraft()): Promise<boolean> {
  const desktop = craft?.desktop as (NativeCraft['desktop'] & {
    preloadWindow?: (options: Record<string, unknown>) => unknown
  }) | undefined
  if (typeof desktop?.preloadWindow !== 'function')
    return false
  try {
    await Promise.resolve(desktop.preloadWindow({ ...SETTINGS_WINDOW_OPTIONS }))
    return true
  }
  catch {
    return false
  }
}

export type PreloadedUsageOutcome =
  | { ok: true, data: UsageReportInput }
  | { ok: false, error: unknown }

interface PreloadedUsageEntry {
  key: string
  expiresAt: number
  promise: Promise<PreloadedUsageOutcome>
}

const PRELOAD_USAGE_TTL_MS = 15_000
let preloadedUsage: PreloadedUsageEntry | null = null

function usagePreloadKey(token: string, baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}::${token}`
}

/**
 * Starts loading the current-period usage overview during launch splash so
 * `UsagePanel` paints without a duplicate fetch or loading spinner flash.
 */
export function preloadStudioUsage(
  token: string,
  api: NativeApi,
  baseUrl: string = studioBaseUrl(),
): Promise<PreloadedUsageOutcome> {
  const key = usagePreloadKey(token, baseUrl)
  const now = Date.now()
  if (preloadedUsage && preloadedUsage.key === key && preloadedUsage.expiresAt > now)
    return preloadedUsage.promise

  const promise: Promise<PreloadedUsageOutcome> = api
    .get<UsageReportInput>('/api/usage', { query: usagePeriodQuery('this_period') })
    .then(data => ({ ok: true as const, data }))
    .catch(error => ({ ok: false as const, error }))

  preloadedUsage = { key, expiresAt: now + PRELOAD_USAGE_TTL_MS, promise }
  return promise
}

/** Consumes a fresh launch-preloaded usage overview for this session, if any. */
export function takePreloadedStudioUsage(
  token: string,
  baseUrl: string = studioBaseUrl(),
): Promise<PreloadedUsageOutcome> | null {
  if (!preloadedUsage)
    return null
  const entry = preloadedUsage
  preloadedUsage = null
  if (entry.key !== usagePreloadKey(token, baseUrl) || entry.expiresAt <= Date.now())
    return null
  return entry.promise
}

/** Drops any cached launch preload (called on sign-out and between test runs). */
export function clearPreloadedStudioUsage(): void {
  preloadedUsage = null
}

/** Keychain-backed session store scoped to MapsHQ Studio. */
export function createStudioSession(): KeychainSession<StudioSession> {
  return keychainSession<StudioSession>({ namespace: 'mapshq', shareToken: true })
}

/**
 * The stored session, or null when there is none. A Keychain that cannot be
 * read counts as signed out, so a screen sends the person to SignIn rather
 * than showing the storage error.
 */
export async function storedStudioSession(session: KeychainSession<StudioSession>): Promise<StudioSession | null> {
  try {
    const stored = await session.get()
    return stored?.token ? stored : null
  }
  catch {
    return null
  }
}

/** Base URL of the MapsHQ server from Craft's app config (defaults to production). */
export function studioBaseUrl(): string {
  const craft = getStudioCraft()
  const url = String(craft?.app?.url || '').replace(/\/+$/, '')
  return url || 'https://mapshq.org'
}

/** Authenticated API client backed by the Keychain session. */
export function createStudioApi(
  session: KeychainSession<StudioSession> = createStudioSession(),
  options: { baseUrl?: string, onUnauthorized?: (error: NativeApiError) => void | Promise<void> } = {},
): NativeApi {
  return nativeApi<StudioSession>({
    baseUrl: options.baseUrl ?? studioBaseUrl(),
    session,
    csrf: '/api/csrf-token',
    onUnauthorized: options.onUnauthorized,
  })
}

/** A finished sign-in, or the challenge an account with two-factor sign-in answers with a code. */
export type SignInResult = { session: StudioSession } | { challenge: string }

interface TokenAnswer {
  token?: string
  access_token?: string
  user?: { email?: string, name?: string }
  requires_two_factor?: boolean
  challenge_token?: string
}

async function storeSignIn(answer: TokenAnswer, email: string, session: KeychainSession<StudioSession>): Promise<StudioSession> {
  const token = answer.access_token || answer.token
  if (!token)
    throw new Error('The server did not return a session token.')
  const stored: StudioSession = { token, email: answer.user?.email ?? email.trim(), name: answer.user?.name ?? undefined }
  await session.set(stored)
  return stored
}

/**
 * Signs in at Stacks' `/login` and stores the session in the Keychain. An
 * account with two-factor sign-in gets a challenge instead, for
 * `verifyStudioCode`; nothing is stored until that succeeds.
 */
export async function signInStudio(
  email: string,
  password: string,
  session: KeychainSession<StudioSession> = createStudioSession(),
  api: NativeApi = createStudioApi(session),
): Promise<SignInResult> {
  const answer = await api.post<TokenAnswer>('/login', { email: email.trim(), password }, { anonymous: true })
  if (answer.requires_two_factor && answer.challenge_token)
    return { challenge: answer.challenge_token }
  return { session: await storeSignIn(answer, email, session) }
}

/**
 * Finishes a two-factor sign-in with an authenticator or recovery code. The
 * challenge works once: after a wrong code, sign in with the password again.
 */
export async function verifyStudioCode(
  challenge: string,
  code: string,
  email: string,
  session: KeychainSession<StudioSession> = createStudioSession(),
  api: NativeApi = createStudioApi(session),
): Promise<StudioSession> {
  const answer = await api.post<TokenAnswer>('/verify-two-factor-login', { challenge_token: challenge, code: code.trim() }, { anonymous: true })
  return await storeSignIn(answer, email, session)
}

/** Clears the Keychain session and notifies the server when possible. */
export async function signOutStudio(
  session: KeychainSession<StudioSession> = createStudioSession(),
  api: NativeApi = createStudioApi(session),
): Promise<void> {
  clearPreloadedStudioUsage()
  try {
    await api.post('/logout', {})
  }
  catch {
    // Clearing local Keychain credentials must succeed even when offline.
  }
  await session.clear()
}

/** Loads Quick Geocode preferences from native storage. */
export async function loadQuickGeocodePrefs(craft: Pick<NativeCraft, 'storage'> | null = getStudioCraft()): Promise<QuickGeocodePrefs> {
  const saved = await craft?.storage?.get<Partial<QuickGeocodePrefs>>(PREFS_KEY)
  return { ...DEFAULT_QUICK_GEOCODE_PREFS, ...(saved ?? {}) }
}

/** Saves Quick Geocode preferences to native storage. */
export async function saveQuickGeocodePrefs(prefs: QuickGeocodePrefs): Promise<void> {
  const craft = getStudioCraft()
  await craft?.storage?.set(PREFS_KEY, prefs)
}

/**
 * Registers the Quick Geocode hotkey, replacing the current one. Rejects with
 * a readable message when macOS or another app holds the combination, and the
 * hotkey that was active stays active. False where the host has no shortcuts.
 */
export async function registerQuickGeocodeHotkey(craft: NativeCraft | null, hotkey: string): Promise<boolean> {
  const shortcuts = craft?.desktop?.shortcuts
  if (!shortcuts)
    return false
  await shortcuts.register(QUICK_GEOCODE_SHORTCUT, hotkey)
  return true
}

/** Extracts string text from a native TextInput event or raw value. */
export function nativeInputText(event: unknown): string {
  if (typeof event === 'string')
    return event
  if (event && typeof event === 'object') {
    const e = event as { target?: { value?: unknown }, nativeEvent?: { text?: unknown, value?: unknown }, text?: unknown, value?: unknown }
    if (typeof e.text === 'string') return e.text
    if (typeof e.value === 'string') return e.value
    if (typeof e.target?.value === 'string') return e.target.value
    if (typeof e.nativeEvent?.text === 'string') return e.nativeEvent.text
    if (typeof e.nativeEvent?.value === 'string') return e.nativeEvent.value
  }
  return ''
}

export { isNativeScreen, keychainSession, nativeApi, NativeApiError, nativeCraft }
