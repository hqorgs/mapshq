import type { LibraryConfig } from '@stacksjs/types/library'

/**
 * MapsHQ ships its public SDK/CLI/MCP/drop-in packages from `packages/`
 * directly rather than through Stacks' component-library builder.
 */
export default {
  name: 'mapshq',
  releaseable: false,
} satisfies LibraryConfig
