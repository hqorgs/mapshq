/** The kinds of file a release manifest lists (#39, app/Data/Manifest.ts); dependency-free so models can import it. */
export const MANIFEST_FILE_KINDS = ['streets', 'places', 'postcodes', 'pois', 'addr', 'addr_manifest', 'prefix', 'tier1', 'timezones', 'boundaries', 'shapes', 'redirects', 'info', 'gate', 'coverage'] as const
export type ManifestFileKind = typeof MANIFEST_FILE_KINDS[number]
