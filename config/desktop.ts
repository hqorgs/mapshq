import type { DesktopConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

const rawUrl = String(env.APP_URL || '').replace(/\/+$/, '')
const apiUrl = rawUrl
  ? (/^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`)
  : 'https://mapshq.org'

/**
 * **MapsHQ Studio** (#132): native macOS AppKit client built from stx native
 * screens under `resources/native/` with no WebView.
 */
export default {
  macos: {
    appName: 'MapsHQ Studio',
    bundleId: 'org.mapshq.studio',
    version: '0.1.0',
    url: apiUrl,
    nativeScreensDir: 'resources/native',
    nativeScreens: ['Main', 'SignIn', 'Overview', 'Keys', 'Playground', 'Settings'],
    initialScreen: 'Main',
    maps: true,
    shareStorage: { auth_token: 'auth.token' },
    window: {
      width: 1180,
      height: 760,
      minWidth: 860,
      minHeight: 540,
    },
    privacy: {
      tracking: false,
      collectedDataTypes: [],
    },
  },
} satisfies DesktopConfig
