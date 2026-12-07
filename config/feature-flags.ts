import type { FeatureFlagsConfig } from '@stacksjs/types'
import { defineFeatureFlags } from '@stacksjs/config'

export default defineFeatureFlags({
  // Stored in the database: a flag decided for a team (/admin/flags, #127) holds across processes and restarts.
  default: 'database',
  missing: 'false',
  drivers: {
    memory: {
      cloneValues: true,
    },
    database: {
      table: 'feature_flags',
      autoCreate: false,
    },
  },
}) satisfies FeatureFlagsConfig
