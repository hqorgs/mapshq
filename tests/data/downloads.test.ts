import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadFile } from '../../app/Data/Downloads'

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
})
