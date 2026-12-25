import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createZstdDecompress } from 'node:zlib'
import { writeZstdLines } from '../../../app/Data/Clustering'
import { freshWriter } from '../../../app/Data/sink'

describe('build outputs written over earlier ones', () => {
  it('start from an empty file', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'sink-')), 'out.bin')
    writeFileSync(file, Buffer.alloc(1000, 7))
    const writer = freshWriter(file)
    writer.write(new Uint8Array(10))
    await writer.end()
    expect(statSync(file).size).toBe(10)
  })

  it('leave a rebuilt zstd file that Bun reads back, with no stale tail', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'sink-')), 'places.jsonl.zst')
    // A longer earlier build, then a rebuild whose compressed output is shorter.
    await writeZstdLines((async function* () { for (let i = 0; i < 5000; i++) yield JSON.stringify({ i, pad: Math.random().toString(36) }) })(), file)
    const lines = ['{"a":1}', '{"b":2}']
    const written = await writeZstdLines((async function* () { yield* lines })(), file)
    expect(statSync(file).size).toBe(written.bytes)
    expect(new TextDecoder().decode(Bun.zstdDecompressSync(readFileSync(file)))).toBe(`${lines.join('\n')}\n`)
  })

  it('write a zstd stream even when there are no lines', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'sink-')), 'postcodes-ee.jsonl.zst')
    const written = await writeZstdLines((async function* (): AsyncGenerator<string> {})(), file)
    // Bun 1.5 and Node refuse to decompress a 0-byte file.
    expect(written).toMatchObject({ lines: 0, bytes: statSync(file).size })
    expect(written.bytes).toBeGreaterThan(0)
    expect(Bun.zstdDecompressSync(readFileSync(file)).length).toBe(0)
    // Shards are the countries' files one after another: an empty one in the middle changes nothing.
    const line = Bun.zstdCompressSync(Buffer.from('{"a":1}\n'))
    const shard = Buffer.concat([line, readFileSync(file), line])
    let text = ''
    for await (const chunk of Readable.from([shard]).pipe(createZstdDecompress())) text += String(chunk)
    expect(text).toBe('{"a":1}\n{"a":1}\n')
  })
})
