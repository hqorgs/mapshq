import type { DesktopConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

const apiUrl = String(env.STX_PUBLIC_MAPSHQ_API_URL || 'https://api.mapshq.org').replace(/\/+$/, '')

/** Native address-verification sample (#138, backed by POST /v1/verify from #141). */
export default {
  macos: {
    appName: 'MapsHQ Address Verify Sample',
    bundleId: 'org.mapshq.samples.address-verify',
    version: '0.1.0',
    url: apiUrl,
    nativeScreensDir: 'resources/native',
    nativeScreens: ['AddressVerify'],
    initialScreen: 'AddressVerify',
    window: {
      width: 540,
      height: 620,
      minWidth: 420,
      minHeight: 480,
    },
  },
} satisfies DesktopConfig
