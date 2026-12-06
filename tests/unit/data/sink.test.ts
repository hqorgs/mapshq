import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
})
