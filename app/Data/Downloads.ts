/**
 * Files other organisations publish, and our own from storage, written to
 * disk. A build takes hours and downloads a hundred files on the way: one
 * closed connection ended a build of 39 countries (#453). So a download that
 * breaks off, or that the server is too busy for, is tried again.
 */

import { rmSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { log } from '@stacksjs/logging'

/** Seconds before each further try. */
const WAITS = [5, 30, 120] as const

/** The server is busy or restarting; any other answer stays the same however often it is asked for. */
const BUSY: ReadonlySet<number> = new Set([429, 502, 503, 504])

/** An answer that asking again does not change. */
class FinalAnswer extends Error {}

/** Whether `error` is a connection that closed, was refused or timed out, and not what the server said. */
export function isBrokenConnection(error: unknown): boolean {
  const { code, name, message } = (error ?? {}) as { code?: unknown, name?: unknown, message?: unknown }
  return /^(?:ECONN|EPIPE|ETIMEDOUT|EAI_AGAIN|Connection(?:Closed|Refused|Reset)|FailedToOpenSocket)/.test(String(code))
    || name === 'TimeoutError'
    || /socket connection was closed|connection (?:closed|reset)|unable to connect/i.test(String(message))
}

export interface TryAgainOptions {
  /** Seconds before each further try. */
  waits?: readonly number[]
  /** Whether another try may end otherwise. */
  when?: (error: unknown) => boolean
}

/** What `work` gives, tried again after an error `when` is true for; `what` names it in the log and in the last error. */
export async function tryAgain<T>(what: string, work: () => Promise<T>, options: TryAgainOptions = {}): Promise<T> {
  const { waits = WAITS, when = isBrokenConnection } = options
  for (let tried = 0; ; tried++) {
    try {
      return await work()
    }
    catch (error) {
      if (!when(error))
        throw error
      const message = error instanceof Error ? error.message : String(error)
      const wait = waits[tried]
      if (wait === undefined)
        throw new Error(`${what}: ${message}`, { cause: error })
      log.warn(`${what}: ${message}; trying again in ${wait} s`)
      await Bun.sleep(wait * 1000)
    }
  }
}

/** How long `steadily` lets a file grow before its bytes go to the disk. */
const FLUSH_EVERY_MS = 100

/** Sends what is written of `file` so far to the disk. A disk that cannot write says so to the writer too, whose error counts. */
async function flushFile(file: string): Promise<void> {
  const handle = await open(file, 'r').catch(() => null)
  await handle?.datasync().catch(() => {})
  await handle?.close().catch(() => {})
}

/**
 * What `work` gives, while the bytes it adds to `file` go to the disk as they
 * come. Left to itself, Linux keeps a download in memory until it has 1.5 GB
 * and then writes that at once: for 13 seconds the disk did nothing else, and
 * searches that had to read from it were refused (#41). `file` may not be
 * there yet, and may be started again.
 */
export async function steadily<T>(file: string, work: () => Promise<T>, flush: (file: string) => Promise<void> = flushFile): Promise<T> {
  let running = true
  const flushing = (async () => {
    while (running) {
      await Bun.sleep(FLUSH_EVERY_MS)
      await flush(file)
    }
  })()
  try {
    return await work()
  }
  finally {
    running = false
    await flushing
  }
}

/** Writes what `url` answers to `file`; `what` names it in an error. Leaves no file behind when it fails. */
export async function downloadFile(url: string, file: string, what: string, options: { fetch?: typeof fetch, waits?: readonly number[] } = {}): Promise<void> {
  const fetchImpl = options.fetch ?? fetch
  try {
    await tryAgain(what, async () => {
      const response = await fetchImpl(url)
      if (!response.ok)
        throw new (BUSY.has(response.status) ? Error : FinalAnswer)(`${what} answered ${response.status}`)
      // The connection can close here as well, halfway through the file.
      await Bun.write(file, response)
    }, { ...(options.waits ? { waits: options.waits } : {}), when: error => !(error instanceof FinalAnswer) })
  }
  catch (error) {
    rmSync(file, { force: true })
    throw error
  }
}
