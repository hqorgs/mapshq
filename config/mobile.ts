import type { MobileConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

const rawUrl = String(env.APP_URL || '').replace(/\/+$/, '')
const appUrl = rawUrl
  ? (/^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`)
  : 'https://mapshq.org'

/**
 * **MapsHQ Companion** (#137): native iOS and Android app built from the same
 * stx native screens under `resources/native/` (`Overview`, `SignIn`, `Alerts`).
 *
 * The app starts on `/` (Craft takes the start path from `url`, which is the
 * site's origin), and Overview and Alerts are its two tabs.
 */
// Android push goes through Firebase Cloud Messaging, which needs the Firebase
// project's google-services.json (#223). Without one the app builds without push.
const googleServicesFile = String(env.ANDROID_GOOGLE_SERVICES_FILE || '').trim() || undefined

const nativeScreens = {
  '/': 'Overview',
  '/sign-in': 'SignIn',
  '/alerts': 'Alerts',
}

// The screens draw in the theme for the phone's Light or Dark Mode, so the shell
// follows it as well. Its backgrounds are those of the default pair, Glacier
// Mint and Basalt Shore (resources/native/desktop/appearance.ts).
const shared = {
  appName: 'MapsHQ',
  url: appUrl,
  renderer: 'native' as const,
  nativeScreens,
  tabs: [
    { id: '/', title: 'Overview', symbol: 'chart.bar.xaxis' },
    { id: '/alerts', title: 'Alerts', symbol: 'bell' },
  ],
  appearance: 'system' as const,
  backgroundColor: '#f4fbf8',
  backgroundColorDark: '#181c1e',
  // Back, the bar's buttons and the selected tab.
  tintColor: '#059669',
  // Full-bleed: each system cuts its own shape (scripts/brand-assets.ts). The launch screen shows it as well.
  appIcon: 'resources/assets/images/app-icon-phone.png',
}

export default {
  ios: {
    ...shared,
    bundleId: 'org.mapshq.companion',
    deploymentTarget: '16.0',
    orientations: ['portrait'],
    urlSchemes: ['mapshq'],
    splash: {
      preloadRoutes: ['/alerts'],
    },
    capabilities: {
      pushNotifications: true,
      secureStorage: true,
      haptics: true,
    },
  },
  android: {
    ...shared,
    packageName: 'org.mapshq.companion',
    googleServicesFile,
    capabilities: {
      pushNotifications: Boolean(googleServicesFile),
      secureStorage: true,
      haptics: true,
    },
  },
} satisfies MobileConfig
