import type { StorageAdapter } from '@stacksjs/storage'
import { afterAll, describe, expect, it } from 'bun:test'
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadVerified } from '../../app/Data/Artifacts'
import { downloadFile, isBrokenConnection, steadily, tryAgain } from '../../app/Data/Downloads'

const dir = mkdtempSync(join(tmpdir(), 'mapshq-downloads-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Answers with each of `answers` in turn. */
function server(...answers: Array<() => Response>): { fetch: typeof fetch, asked: () => number } {
  let asked = 0
  return { fetch: (async () => answers[asked++]!()) as unknown as typeof fetch, asked: () => asked }
}
const closed = (): never => {
  throw Object.assign(new Error('The socket connection was closed unexpectedly.'), { code: 'ECONNRESET' })
}
/** A connection that closes after the first bytes. */
const brokenOff = (): Response => new Response(new ReadableStream({
  start: controller => controller.enqueue(new TextEncoder().encode('half of')),
  pull: controller => controller.error(new Error('closed halfway')),
}))

describe('downloads of a build (#453)', () => {
  it('tries again when the connection closes, halfway through the file too, and when the server is busy', async () => {
    const file = join(dir, 'again.csv')
    const { fetch, asked } = server(closed, brokenOff, () => new Response('wait', { status: 503 }), () => new Response('all of it'))
    await downloadFile('https://example.test/again.csv', file, 'street names', { fetch, waits: [0, 0, 0] })
    expect(readFileSync(file, 'utf8')).toBe('all of it')
    expect(asked()).toBe(4)
  })

  it('names the file when it gives up, and leaves nothing half-written', async () => {
    const file = join(dir, 'never.csv')
    const { fetch, asked } = server(closed, brokenOff)
    expect(await downloadFile('https://example.test/never.csv', file, 'south-tyrol-street-names-it', { fetch, waits: [0] }).catch(error => String(error))).toContain('south-tyrol-street-names-it: closed halfway')
    expect(asked()).toBe(2)
    expect(existsSync(file)).toBe(false)
  })

  it('asks once for a file that is not there', async () => {
    const { fetch, asked } = server(() => new Response('gone', { status: 404 }))
    expect(await downloadFile('https://example.test/gone.csv', join(dir, 'gone.csv'), 'names', { fetch, waits: [0, 0] }).catch(error => String(error))).toContain('names answered 404')
    expect(asked()).toBe(1)
  })

  it('goes on where a file from storage broke off, and leaves nothing half-written', async () => {
    const sha256 = new Bun.CryptoHasher('sha256').update('first second').digest('hex')
    const resumed: boolean[] = []
    // Stacks' storage keeps `<file>.part` for the next try where it may resume.
    const disk = (failures: number) => ({
      async downloadTo(_key: string, file: string, options: { resume?: boolean }) {
        resumed.push(!!options.resume)
        if (resumed.length <= failures) {
          writeFileSync(`${file}.part`, 'first ')
          closed()
        }
        appendFileSync(`${file}.part`, 'second')
        renameSync(`${file}.part`, file)
        return { checksum: new Bun.CryptoHasher('sha256').update(readFileSync(file)).digest('hex') }
      },
    }) as unknown as StorageAdapter
    const file = join(dir, 'shard.jsonl')
    await downloadVerified(disk(1), 'releases/x/shard.jsonl', file, sha256, 'expected', [0])
    expect(readFileSync(file, 'utf8')).toBe('first second')
    expect(resumed).toEqual([true, true])

    resumed.length = 0
    expect(await downloadVerified(disk(9), 'releases/x/other.jsonl', join(dir, 'other.jsonl'), sha256, 'expected', [0]).catch(error => String(error))).toContain('releases/x/other.jsonl: The socket')
    expect(readdirSync(dir).filter(name => name.startsWith('other'))).toEqual([])
  })

  it('sends a file to the disk while it grows, and stops with the download (#41)', async () => {
    const file = join(dir, 'growing.sqlite')
    const flushed: number[] = []
    const flush = async (name: string): Promise<void> => { flushed.push(existsSync(name) ? readFileSync(name).length : -1) }
    const given = await steadily(file, async () => {
      await Bun.sleep(150)
      for (let i = 0; i < 4; i++) {
        appendFileSync(file, 'x'.repeat(10))
        await Bun.sleep(110)
      }
      return 'done'
    }, flush)
    expect(given).toBe('done')
    // Before the file is there, and at least twice on the way.
    expect(flushed[0]).toBe(-1)
    expect(new Set(flushed.filter(size => size > 0)).size).toBeGreaterThanOrEqual(2)
    const times = flushed.length
    await Bun.sleep(250)
    expect(flushed.length).toBe(times)
    // What goes wrong is the download's own error, with the real flush too.
    expect(await steadily(file, async () => { throw new Error('no space left') }).catch(error => String(error))).toBe('Error: no space left')
    expect(readFileSync(file, 'utf8')).toHaveLength(40)
  })

  it('tries nothing again but a broken connection', async () => {
    let tried = 0
    const denied = async (): Promise<never> => {
      tried++
      throw new Error('AWS Error [AccessDenied]: Access Denied')
    }
    expect(await tryAgain('a file', denied, { waits: [0, 0] }).catch(error => error.message)).toBe('AWS Error [AccessDenied]: Access Denied')
    expect(tried).toBe(1)
    expect(isBrokenConnection(Object.assign(new Error('no'), { code: 'ConnectionClosed' }))).toBe(true)
    expect(isBrokenConnection(new Error('The socket connection was closed unexpectedly. For more information…'))).toBe(true)
    expect(isBrokenConnection(undefined)).toBe(false)
  })
})
