import type { DesktopConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

const rawUrl = String(env.APP_URL || '').replace(/\/+$/, '')
const apiUrl = rawUrl
  ? (/^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`)
  : 'https://mapshq.org'

/**
 * The public half of the key that signs Studio's updates (#139), as
 * `./buddy desktop:keygen` prints it. Installed apps trust only updates signed
 * with its private half, DESKTOP_UPDATE_PRIVATE_KEY in .env.production.
 * DESKTOP_UPDATE_PUBLIC_KEY overrides it to rehearse a release (DEPLOY.md), and
 * DESKTOP_UPDATE_FEED_URL the feed, to update from this checkout's own server.
 */
const UPDATE_PUBLIC_KEY = 'ed25519-public:MCowBQYDK2VwAyEAG4M_jEL9yRJ4qTwwSHnCx2341PipNzxyIUoYCFBrUnY'
const updateKey = String(env.DESKTOP_UPDATE_PUBLIC_KEY || UPDATE_PUBLIC_KEY)

/**
 * **MapsHQ Studio** (#132): native macOS AppKit client built from stx native
 * screens under `resources/native/` with no WebView.
 */
export default {
  macos: {
    appName: 'MapsHQ Studio',
    bundleId: 'org.mapshq.studio',
    // The release workflow sets both, from the studio-v* tag and its run number.
    version: String(env.STUDIO_VERSION || '0.1.0'),
    ...(env.STUDIO_BUILD_NUMBER ? { buildNumber: String(env.STUDIO_BUILD_NUMBER) } : {}),
    ...(env.APPLE_TEAM_ID ? { teamId: String(env.APPLE_TEAM_ID) } : {}),
    category: 'public.app-category.developer-tools',
    icon: 'resources/assets/images/app-icon.png',
    url: apiUrl,
    nativeScreens: ['Main', 'SignIn', 'Overview', 'Keys', 'Playground', 'Settings', 'QuickGeocode'],
    nativeApp: 'resources/native/app.ts',
    assets: { sidebar: 'resources/desktop/sidebar', 'launch-lockup.png': 'resources/desktop/launch-lockup.png' },
    maps: true,
    shareStorage: { auth_token: 'auth.token' },
    // Prewarm Settings during launch splash and hide on close so Cmd+, opens instantly.
    prewarmWindows: [
      {
        name: 'settings',
        screen: 'Settings',
        title: 'MapsHQ Settings',
        width: 800,
        height: 560,
        minWidth: 740,
        minHeight: 460,
        titlebarStyle: 'transparent',
      },
    ],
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
    // Releases go to the artifacts bucket under desktop-updates/, and the
    // framework serves them from it at /api/updates.
    ...(updateKey
      ? {
          updates: {
            feedUrl: String(env.DESKTOP_UPDATE_FEED_URL || 'https://mapshq.org/api/updates'),
            publicKeys: { main: updateKey },
            // A rehearsal without the bucket publishes to this machine.
            disk: env.MAPS_ARTIFACTS_BUCKET ? 'artifacts' : 'local',
          },
        }
      : {}),
    window: {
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
