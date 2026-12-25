import { statSync } from 'node:fs'

/**
 * Whether `file` has to go through a zstd decoder: it is named `.zst` and has
 * bytes in it. Releases built up to 2026-12-25 hold a 0-byte
 * `postcodes-<cc>.jsonl.zst` for each country without postcode data. That is
 * empty content, but not a zstd stream: Bun 1.5 and Node refuse it with
 * "unexpected end of file", which Bun 1.4 did not.
 */
export function needsZstdDecoder(file: string): boolean {
  return file.endsWith('.zst') && statSync(file).size > 0
}
