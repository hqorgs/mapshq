/**
 * MapsHQ Studio native session & API wrapper (#132).
 *
 * Delegates keychain persistence and authenticated requests directly to
 * `@stacksjs/stx/native` (`keychainSession` and `nativeApi`, stacksjs/stx#2325)
 * rather than re-implementing storage or auth logic in this repository.
 */

import type { NativeCraft } from '@stacksjs/stx/native/runtime/craft'
import type { KeychainSession, NativeApi, NativeSession } from '@stacksjs/stx/native/session'
import { isNativeScreen, keychainSession, nativeApi, NativeApiError, nativeCraft } from '@stacksjs/stx/native/session'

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
    onUnauthorized: options.onUnauthorized,
  })
}

export interface SignInResult {
  session: StudioSession
}

/**
 * Signs in against the existing Stacks `/login` token endpoint, persists the
 * session in the macOS Keychain, and returns the stored session.
 */
export async function signInStudio(
  email: string,
  password: string,
  session: KeychainSession<StudioSession> = createStudioSession(),
  api: NativeApi = createStudioApi(session),
): Promise<SignInResult> {
  const payload = await api.post<{
    token?: string
    access_token?: string
    data?: { token?: string, user?: { email?: string, name?: string } }
    user?: { email?: string, name?: string }
  }>('/login', { email: email.trim(), password }, { anonymous: true })

  const token = payload.token || payload.access_token || payload.data?.token
  if (!token)
    throw new Error('The server did not return a session token.')

  const user = payload.user ?? payload.data?.user
  const stored: StudioSession = {
    token,
    email: user?.email ?? email.trim(),
    name: user?.name ?? undefined,
  }
  await session.set(stored)
  return { session: stored }
}

/** Clears the Keychain session and notifies the server when possible. */
export async function signOutStudio(
  session: KeychainSession<StudioSession> = createStudioSession(),
  api: NativeApi = createStudioApi(session),
): Promise<void> {
  try {
    await api.post('/logout', {})
  }
  catch {
    // Clearing local Keychain credentials must succeed even when offline.
  }
  await session.clear()
}

/** Loads Quick Geocode preferences from native storage. */
export async function loadQuickGeocodePrefs(): Promise<QuickGeocodePrefs> {
  const craft = getStudioCraft()
  const saved = await craft?.storage?.get<Partial<QuickGeocodePrefs>>(PREFS_KEY)
  return { ...DEFAULT_QUICK_GEOCODE_PREFS, ...(saved ?? {}) }
}

/** Saves Quick Geocode preferences to native storage. */
export async function saveQuickGeocodePrefs(prefs: QuickGeocodePrefs): Promise<void> {
  const craft = getStudioCraft()
  await craft?.storage?.set(PREFS_KEY, prefs)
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
