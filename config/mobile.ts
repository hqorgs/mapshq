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

const tabs = [
  { id: '/', title: 'Overview', symbol: 'chart.bar.xaxis' },
  { id: '/alerts', title: 'Alerts', symbol: 'bell' },
]

export default {
  ios: {
    renderer: 'native',
    nativeScreens,
    tabs,
    nativeScreensDir: 'resources/native',
    appName: 'MapsHQ',
    bundleId: 'org.mapshq.companion',
    url: appUrl,
    deploymentTarget: '16.0',
    orientations: ['portrait'],
    urlSchemes: ['mapshq'],
    capabilities: {
      pushNotifications: true,
      secureStorage: true,
      haptics: true,
    },
  },
  android: {
    renderer: 'native',
    nativeScreens,
    tabs,
    nativeScreensDir: 'resources/native',
    appName: 'MapsHQ',
    packageName: 'org.mapshq.companion',
    url: appUrl,
    googleServicesFile,
    capabilities: {
      pushNotifications: Boolean(googleServicesFile),
      secureStorage: true,
      haptics: true,
    },
  },
} satisfies MobileConfig
