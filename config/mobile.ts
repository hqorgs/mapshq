import type { MobileConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

const rawUrl = String(env.APP_URL || '').replace(/\/+$/, '')
const appUrl = rawUrl
  ? (/^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`)
  : 'https://mapshq.org'

/**
 * **MapsHQ Companion** (#137): native iOS and Android app built from the same
 * stx native screens under `resources/native/` (`Overview`, `SignIn`, `Alerts`).
 */
export default {
  ios: {
    renderer: 'native',
    nativeScreens: {
      '/m/': 'Overview',
      '/m/sign-in': 'SignIn',
      '/m/alerts': 'Alerts',
    },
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
    nativeScreens: {
      '/m/': 'Overview',
      '/m/sign-in': 'SignIn',
      '/m/alerts': 'Alerts',
    },
    nativeScreensDir: 'resources/native',
    appName: 'MapsHQ',
    packageName: 'org.mapshq.companion',
    url: appUrl,
    capabilities: {
      pushNotifications: true,
      secureStorage: true,
      haptics: true,
    },
  },
} satisfies MobileConfig
