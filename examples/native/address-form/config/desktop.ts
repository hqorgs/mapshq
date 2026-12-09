import type { DesktopConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

const apiUrl = String(env.MAPSHQ_API_URL || 'https://api.mapshq.org').replace(/\/+$/, '')

/** Native address-autocomplete checkout sample (#138). */
export default {
  macos: {
    appName: 'MapsHQ Address Form Sample',
    bundleId: 'org.mapshq.samples.address-form',
    version: '0.1.0',
    url: apiUrl,
    nativeScreensDir: 'resources/native',
    nativeScreens: ['AddressForm'],
    initialScreen: 'AddressForm',
    permissions: {
      location: 'Bias address suggestions toward your current location.',
    },
    window: {
      width: 560,
      height: 680,
      minWidth: 420,
      minHeight: 520,
    },
  },
} satisfies DesktopConfig
