/**
 * Downloads that survive a dropped connection. The city and register readers
 * fetch dozens to hundreds of files, and one that breaks off would cost a build
 * its hours. Only what may go better the next time is tried again: a broken
 * connection, a cut-off file, a busy server. An answer that says no is final.
 */

/** An error worth another try. */
export class TryAgain extends Error {}

const BUSY = new Set([429, 502, 503, 504])
const DROPPED = /^(?:ECONN|ETIMEDOUT|EPIPE|EAI_AGAIN|Connection|FailedToOpenSocket|Timeout|UND_ERR)/

/** The error for a server's answer that is not the file: worth another try when the server is only busy. */
export const answered = (status: number, message: string): Error => BUSY.has(status) ? new TryAgain(message) : new Error(message)

const mayPass = (error: unknown): boolean =>
  error instanceof TryAgain || (error instanceof Error && (error.name === 'TimeoutError' || DROPPED.test(String((error as { code?: unknown }).code ?? ''))))

/** `task`, up to `tries` times, with a pause that doubles. It has to start afresh each time, its reading of the body included. */
export async function again<T>(task: () => Promise<T>, { tries = 4, pauseMs = 5_000 }: { tries?: number, pauseMs?: number } = {}): Promise<T> {
  for (let left = tries - 1; ; left--) {
    try {
      return await task()
    }
    catch (error) {
      if (left <= 0 || !mayPass(error))
        throw error
      await Bun.sleep(pauseMs * 2 ** (tries - 1 - left))
    }
  }
}
