/**
 * Files other organisations publish, written to disk. A build takes hours and
 * reads a dozen small servers on the way: one connection South Tyrol's map
 * server closed ended a build of 39 countries (#453). So a download that
 * breaks off, or that the server is too busy for, is tried again.
 */

import { rmSync } from 'node:fs'
import { log } from '@stacksjs/logging'

/** Seconds before each further try. */
const WAITS = [5, 30, 120] as const

/** The server is busy or restarting; any other answer stays the same however often it is asked for. */
const BUSY: ReadonlySet<number> = new Set([429, 502, 503, 504])

export interface DownloadOptions {
  fetch?: typeof fetch
  /** Seconds before each further try. */
  waits?: readonly number[]
}

/** Writes what `url` answers to `file`; `what` names it in an error. Leaves no file behind when it fails. */
export async function downloadFile(url: string, file: string, what: string, options: DownloadOptions = {}): Promise<void> {
  const { fetch: fetchImpl = fetch, waits = WAITS } = options
  for (let tried = 0; ; tried++) {
    let failure: Error
    try {
      const response = await fetchImpl(url)
      if (response.ok) {
        // The connection can close here as well, halfway through the file.
        await Bun.write(file, response)
        return
      }
      failure = new Error(`${what} answered ${response.status}`)
      if (!BUSY.has(response.status))
        throw Object.assign(failure, { final: true })
    }
    catch (error) {
      rmSync(file, { force: true })
      failure = error instanceof Error ? error : new Error(String(error))
      if ('final' in failure)
        throw failure
    }
    const wait = waits[tried]
    if (wait === undefined)
      throw new Error(`${what}: ${failure.message}`, { cause: failure })
    log.warn(`${what}: ${failure.message}; trying again in ${wait} s`)
    await Bun.sleep(wait * 1000)
  }
}
