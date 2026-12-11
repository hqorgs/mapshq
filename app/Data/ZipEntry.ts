/**
 * One file out of a zip archive on disk, decompressed as a stream (#157).
 *
 * `readZipEntry` (ts-maps/gazetteer) reads a whole archive and inflates an
 * entry into memory, which suits the GeoNames and timezone archives. The IP
 * databases do not fit that way: IP2Location's IPv6 CSV is 920 MB inflated.
 * This reads the archive's central directory, then streams the one entry
 * through `DecompressionStream('deflate-raw')`, checking its CRC-32 and size
 * as the bytes pass, so a damaged download fails instead of building a
 * truncated database.
 *
 * Stored (0) and deflated (8) entries are read here; Deflate64 (9) entries,
 * which USDOT's NAD archive uses and no Web stream decodes, are inflated by
 * 7-Zip (p7zip, declared in config/deps.ts). ZIP64 archives, with entries and
 * offsets past 4 GiB, are read too.
 */

import { openSync, readSync, closeSync, fstatSync } from 'node:fs'

export interface ZipEntryInfo {
  name: string
  method: number
  crc32: number
  compressedSize: number
  size: number
  /** Offset of the entry's local header in the archive. */
  headerOffset: number
  /** DOS date and time from the entry header, as a UTC-less ISO date (`2026-11-30`). */
  modified: string
}

const EOCD_SIGNATURE = 0x06054B50
const EOCD64_LOCATOR_SIGNATURE = 0x07064B50
const EOCD64_SIGNATURE = 0x06064B50
const ZIP64_EXTRA = 0x0001
const CENTRAL_SIGNATURE = 0x02014B50
const LOCAL_SIGNATURE = 0x04034B50

function readAt(fd: number, offset: number, length: number): Uint8Array {
  const out = new Uint8Array(length)
  let done = 0
  while (done < length) {
    const n = readSync(fd, out, done, length - done, offset + done)
    if (n <= 0)
      throw new Error(`zip: unexpected end of file at ${offset + done}`)
    done += n
  }
  return out
}

function dosDate(date: number): string {
  const year = 1980 + (date >> 9)
  const month = (date >> 5) & 15
  const day = date & 31
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Every entry in the archive at `file`, from its central directory. */
export function zipEntries(file: string): ZipEntryInfo[] {
  const fd = openSync(file, 'r')
  try {
    const size = fstatSync(fd).size
    // The end-of-central-directory record is 22 bytes plus a comment of up to 65,535.
    const tailLength = Math.min(size, 22 + 65_535)
    const tail = readAt(fd, size - tailLength, tailLength)
    const view = new DataView(tail.buffer)
    let eocd = -1
    for (let i = tailLength - 22; i >= 0; i--) {
      if (view.getUint32(i, true) === EOCD_SIGNATURE) {
        eocd = i
        break
      }
    }
    if (eocd < 0)
      throw new Error(`zip: ${file} is not a zip archive`)
    let count = view.getUint16(eocd + 10, true)
    let directorySize = view.getUint32(eocd + 12, true)
    let directoryOffset = view.getUint32(eocd + 16, true)
    if (count === 0xFFFF || directorySize === 0xFFFFFFFF || directoryOffset === 0xFFFFFFFF) {
      // ZIP64: the real figures are in the ZIP64 end record, found through
      // the locator just before the classic one.
      if (eocd < 20 || view.getUint32(eocd - 20, true) !== EOCD64_LOCATOR_SIGNATURE)
        throw new Error(`zip: ${file} has no ZIP64 end record locator`)
      const record = new DataView(readAt(fd, Number(view.getBigUint64(eocd - 20 + 8, true)), 56).buffer)
      if (record.getUint32(0, true) !== EOCD64_SIGNATURE)
        throw new Error(`zip: ${file} has a damaged ZIP64 end record`)
      count = Number(record.getBigUint64(32, true))
      directorySize = Number(record.getBigUint64(40, true))
      directoryOffset = Number(record.getBigUint64(48, true))
    }
    const directory = readAt(fd, directoryOffset, directorySize)
    const dir = new DataView(directory.buffer)
    const entries: ZipEntryInfo[] = []
    let at = 0
    for (let i = 0; i < count; i++) {
      if (dir.getUint32(at, true) !== CENTRAL_SIGNATURE)
        throw new Error(`zip: ${file} has a damaged central directory`)
      const nameLength = dir.getUint16(at + 28, true)
      const extraLength = dir.getUint16(at + 30, true)
      const commentLength = dir.getUint16(at + 32, true)
      let compressedSize = dir.getUint32(at + 20, true)
      let uncompressedSize = dir.getUint32(at + 24, true)
      let headerOffset = dir.getUint32(at + 42, true)
      if (compressedSize === 0xFFFFFFFF || uncompressedSize === 0xFFFFFFFF || headerOffset === 0xFFFFFFFF) {
        // The ZIP64 extra field holds, in this order, each of these that is maxed out.
        let extra = at + 46 + nameLength
        const end = extra + extraLength
        while (extra + 4 <= end && dir.getUint16(extra, true) !== ZIP64_EXTRA)
          extra += 4 + dir.getUint16(extra + 2, true)
        if (extra + 4 > end)
          throw new Error(`zip: ${file} has an entry past 4 GiB without its ZIP64 sizes`)
        let field = extra + 4
        const next = (): number => {
          const value = Number(dir.getBigUint64(field, true))
          field += 8
          return value
        }
        if (uncompressedSize === 0xFFFFFFFF) uncompressedSize = next()
        if (compressedSize === 0xFFFFFFFF) compressedSize = next()
        if (headerOffset === 0xFFFFFFFF) headerOffset = next()
      }
      entries.push({
        name: new TextDecoder().decode(directory.subarray(at + 46, at + 46 + nameLength)),
        method: dir.getUint16(at + 10, true),
        crc32: dir.getUint32(at + 16, true),
        compressedSize,
        size: uncompressedSize,
        headerOffset,
        modified: dosDate(dir.getUint16(at + 14, true)),
      })
      at += 46 + nameLength + extraLength + commentLength
    }
    return entries
  }
  finally {
    closeSync(fd)
  }
}

/** The entry named `name`, or the first whose name ends with it (`.CSV`), or null. */
export function findZipEntry(file: string, name: string | RegExp): ZipEntryInfo | null {
  const entries = zipEntries(file)
  return entries.find(e => typeof name === 'string' ? e.name === name : name.test(e.name)) ?? null
}

/**
 * The decompressed bytes of `entry` as a stream. The stream errors when the
 * archive ends early, or when the bytes' CRC-32 or length differ from the
 * central directory's.
 */
export function zipEntryStream(file: string, entry: ZipEntryInfo): ReadableStream<Uint8Array> {
  const fd = openSync(file, 'r')
  let local: DataView
  try {
    local = new DataView(readAt(fd, entry.headerOffset, 30).buffer)
  }
  finally {
    closeSync(fd)
  }
  if (local.getUint32(0, true) !== LOCAL_SIGNATURE)
    throw new Error(`zip: ${file} has no local header for ${entry.name}`)
  const dataStart = entry.headerOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true)
  const raw = (): ReadableStream<Uint8Array> => Bun.file(file).slice(dataStart, dataStart + entry.compressedSize).stream()
  let body: ReadableStream<Uint8Array>
  if (entry.method === 8)
    body = raw().pipeThrough(new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>)
  else if (entry.method === 0)
    body = raw()
  else if (entry.method === 9)
    body = sevenZipEntry(file, entry.name)
  else
    throw new Error(`zip: ${entry.name} uses compression method ${entry.method}; only stored, deflated and Deflate64 entries are read`)

  let crc = 0
  let length = 0
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      crc = Bun.hash.crc32(chunk, crc)
      length += chunk.byteLength
      controller.enqueue(chunk)
    },
    flush() {
      if (length !== entry.size)
        throw new Error(`zip: ${entry.name} inflated to ${length} bytes, the archive says ${entry.size}`)
      if ((crc >>> 0) !== (entry.crc32 >>> 0))
        throw new Error(`zip: ${entry.name} fails its CRC-32 check; the archive is damaged`)
    },
  }))
}

/**
 * A Deflate64 entry, inflated by 7-Zip to stdout (`-spd`: the name is matched
 * as written, not as a wildcard). Not Info-ZIP's unzip: Pantry's build has no
 * ZIP64 or large-file support and misreads an 8.5 GB archive. The caller's
 * CRC-32 and length checks still apply to what it writes.
 */
function sevenZipEntry(file: string, name: string): ReadableStream<Uint8Array> {
  let child: ReturnType<typeof Bun.spawn>
  try {
    child = Bun.spawn(['7z', 'e', '-so', '-bd', '-bso0', '-bsp0', '-spd', '--', file, name], { stdout: 'pipe', stderr: 'pipe' })
  }
  catch (error) {
    throw new Error(`zip: ${name} is compressed with Deflate64, which needs 7-Zip's 7z on PATH (p7zip, config/deps.ts): ${(error as Error).message}`)
  }
  const stdout = child.stdout as ReadableStream<Uint8Array>
  return stdout.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    async flush() {
      const code = await child.exited
      if (code !== 0)
        throw new Error(`zip: 7z could not inflate ${name} (exit ${code}): ${(await new Response(child.stderr as ReadableStream).text()).trim()}`)
    },
  }))
}
