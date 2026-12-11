import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findZipEntry, zipEntries, zipEntryStream } from '../../../app/Data/ZipEntry'
import { zipBytes } from '../../fixtures/ip'

const dir = mkdtempSync(join(tmpdir(), 'mapshq-zip-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function write(name: string, bytes: Uint8Array): string {
  const file = join(dir, name)
  writeFileSync(file, bytes)
  return file
}

const text = async (stream: ReadableStream<Uint8Array>): Promise<string> => new Response(stream).text()
const big = Array.from({ length: 20_000 }, (_, i) => `"${i}","${i + 1}","row ${i}"`).join('\n')

describe('zip entries (#157)', () => {
  it('lists the central directory with each entry\'s DOS date', () => {
    const file = write('list.zip', zipBytes([{ name: 'README.TXT', text: 'hello' }, { name: 'DATA.CSV', text: big, date: '2026-11-30' }]))
    const entries = zipEntries(file)
    expect(entries.map(e => [e.name, e.method, e.size, e.modified])).toEqual([
      ['README.TXT', 8, 5, '2026-12-01'],
      ['DATA.CSV', 8, new TextEncoder().encode(big).byteLength, '2026-11-30'],
    ])
    expect(findZipEntry(file, /\.CSV$/i)?.name).toBe('DATA.CSV')
    expect(findZipEntry(file, 'README.TXT')?.name).toBe('README.TXT')
    expect(findZipEntry(file, 'MISSING')).toBeNull()
  })

  it('streams deflated and stored entries back to their exact bytes', async () => {
    const file = write('stream.zip', zipBytes([{ name: 'A.CSV', text: big }, { name: 'B.CSV', text: 'stored text', method: 0 }]))
    expect(await text(zipEntryStream(file, findZipEntry(file, 'A.CSV')!))).toBe(big)
    expect(await text(zipEntryStream(file, findZipEntry(file, 'B.CSV')!))).toBe('stored text')
  })

  it('fails a damaged entry on its CRC-32 instead of passing truncated data on', async () => {
    const bytes = zipBytes([{ name: 'S.CSV', text: 'abcdefghij', method: 0 }])
    // Flip one data byte (after the 30-byte local header and the 5-byte name).
    bytes[30 + 5 + 3]! ^= 0xFF
    const file = write('damaged.zip', bytes)
    await expect(text(zipEntryStream(file, findZipEntry(file, 'S.CSV')!))).rejects.toThrow(/CRC-32/)
  })

  it('fails an entry whose length differs from the directory\'s', async () => {
    const bytes = zipBytes([{ name: 'S.CSV', text: 'abcdefghij', method: 0 }])
    const view = new DataView(bytes.buffer)
    const central = bytes.byteLength - 22 - 46 - 5
    // Claim one byte more inflated than there is.
    view.setUint32(central + 24, 11, true)
    const file = write('short.zip', bytes)
    await expect(text(zipEntryStream(file, findZipEntry(file, 'S.CSV')!))).rejects.toThrow(/inflated to 10 bytes/)
  })

  it('refuses files that are not zips, and a ZIP64 marker with no ZIP64 record behind it', () => {
    expect(() => zipEntries(write('plain.txt', new TextEncoder().encode('not a zip at all, just text')))).toThrow(/not a zip/)
    const bytes = zipBytes([{ name: 'S.CSV', text: 'x' }])
    new DataView(bytes.buffer).setUint32(bytes.byteLength - 22 + 16, 0xFFFFFFFF, true)
    expect(() => zipEntries(write('zip64.zip', bytes))).toThrow(/ZIP64 end record locator/)
  })

  // USDOT's NAD archive is 8.5 GB of ZIP64 with a Deflate64 entry (#23).
  it.skipIf(!Bun.which('zip'))('reads a ZIP64 archive', async () => {
    const source = write('Z64.CSV', new TextEncoder().encode(big))
    const file = join(dir, 'real64.zip')
    expect(Bun.spawnSync(['zip', '-q', '-j', '-fz', file, source]).exitCode).toBe(0)
    const entry = findZipEntry(file, 'Z64.CSV')!
    expect(entry.size).toBe(new TextEncoder().encode(big).byteLength)
    expect(await text(zipEntryStream(file, entry))).toBe(big)
  })

  it.skipIf(!Bun.which('7z') || !Bun.which('unzip'))('inflates a Deflate64 entry through unzip, still checking it', async () => {
    const source = write('D64.CSV', new TextEncoder().encode(big))
    const file = join(dir, 'deflate64.zip')
    expect(Bun.spawnSync(['7z', 'a', '-tzip', '-mm=Deflate64', file, source]).exitCode).toBe(0)
    const entry = findZipEntry(file, 'D64.CSV')!
    expect(entry.method).toBe(9)
    expect(await text(zipEntryStream(file, entry))).toBe(big)
    // A directory that disagrees with the bytes fails, as for any other entry.
    await expect(text(zipEntryStream(file, { ...entry, crc32: entry.crc32 ^ 1 }))).rejects.toThrow(/CRC-32/)
  })
})
