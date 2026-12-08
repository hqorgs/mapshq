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

  it('refuses files that are not zips, and ZIP64 archives', () => {
    expect(() => zipEntries(write('plain.txt', new TextEncoder().encode('not a zip at all, just text')))).toThrow(/not a zip/)
    const bytes = zipBytes([{ name: 'S.CSV', text: 'x' }])
    new DataView(bytes.buffer).setUint32(bytes.byteLength - 22 + 16, 0xFFFFFFFF, true)
    expect(() => zipEntries(write('zip64.zip', bytes))).toThrow(/ZIP64/)
  })
})
