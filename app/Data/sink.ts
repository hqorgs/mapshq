import { writeFileSync } from 'node:fs'

/**
 * A FileSink over an empty file. `Bun.file(path).writer()` opens without
 * truncating (Bun 1.4.4), so writing fewer bytes than the file already held
 * leaves the old tail behind it: a rebuilt `places.jsonl.zst` kept 38 stale
 * bytes after its new frame, which `Bun.zstdDecompressSync` rejects as
 * InvalidZstdData, and the release would not load. Every build output is
 * written through this, since a resumed or repeated build writes over its
 * earlier files.
 */
export function freshWriter(path: string): ReturnType<ReturnType<typeof Bun.file>['writer']> {
  writeFileSync(path, '')
  return Bun.file(path).writer()
}
