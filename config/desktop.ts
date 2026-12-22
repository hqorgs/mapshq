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
    nativeScreens: ['Main', 'SignIn', 'Overview', 'Keys', 'Playground', 'Settings', 'QuickGeocode'],
    initialScreen: 'Main',
    nativeApp: 'resources/native/app.ts',
    assets: { sidebar: 'resources/desktop/sidebar' },
    maps: true,
    shareStorage: { auth_token: 'auth.token' },
    statusItems: [
      {
        id: 'quick-geocode',
        icon: 'mappin.and.ellipse',
        tooltip: 'MapsHQ Quick Geocode',
        popover: {
          screen: 'QuickGeocode',
          width: 340,
          height: 380,
        },
        menu: [
          { id: 'open-studio', label: 'Open MapsHQ Studio' },
          { id: 'settings', label: 'Settings...', shortcut: 'cmd+,' },
          { separator: true },
          { id: 'quit', label: 'Quit MapsHQ Studio', shortcut: 'cmd+q' },
        ],
      },
    ],
    globalShortcuts: [
      { id: 'summon-quick-geocode', accelerator: 'cmd+shift+space' },
    ],
    window: {
      width: 1180,
      height: 760,
      minWidth: 860,
      minHeight: 540,
      titlebarStyle: 'transparent',
      trafficLights: [16, 16],
    },
    privacy: {
      tracking: false,
      collectedDataTypes: [],
    },
  },
} satisfies DesktopConfig
