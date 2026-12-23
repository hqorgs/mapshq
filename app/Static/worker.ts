/**
 * The main thread's side of `static-map.worker.ts` (#165): a few workers kept
 * for reuse, a queue in front of them, and a deadline that covers the wait.
 */
import type { DrawRequest } from './draw'
import type { StaticWorkerReply, StaticWorkerRequest } from './static-map.worker'
import { ApiError } from '../Support/ApiError'

export interface DrawOptions {
  concurrency: number
  timeoutMs: number
  readTile: (url: string, signal: AbortSignal) => Promise<Uint8Array | null>
}

const idle: Worker[] = []
const queue: Array<() => void> = []
let busy = 0

function send(worker: Worker, message: StaticWorkerRequest): void {
  worker.postMessage(message)
}

function start(): Worker {
  // `ref: false`: an idle worker is no reason for a command or a test to stay running.
  return new Worker(new URL('./static-map.worker.ts', import.meta.url).href, { ref: false })
}

const tooSlow = (timeoutMs: number): ApiError =>
  new ApiError('unavailable', `The map could not be drawn within ${timeoutMs / 1000} s`, { retryAfter: 5 })

/** Wait for a turn, but no longer than the deadline. */
async function turn(limit: number, deadline: AbortSignal, timeoutMs: number): Promise<void> {
  if (busy < limit) {
    busy++
    return
  }
  await new Promise<void>((resolve, reject) => {
    const expired = (): void => {
      const at = queue.indexOf(go)
      if (at >= 0)
        queue.splice(at, 1)
      reject(tooSlow(timeoutMs))
    }
    // The turn passes straight from the drawing that ends, so `busy` stands.
    const go = (): void => {
      deadline.removeEventListener('abort', expired)
      resolve()
    }
    deadline.addEventListener('abort', expired, { once: true })
    queue.push(go)
  })
}

function release(): void {
  const next = queue.shift()
  if (next)
    next()
  else
    busy--
}

/** Draw in a worker. A tile that cannot be read ends the drawing with that tile's error. */
export async function drawInWorker(request: DrawRequest, options: DrawOptions): Promise<{ png: Uint8Array, tiles: number }> {
  const deadline = AbortSignal.timeout(options.timeoutMs)
  await turn(Math.max(1, options.concurrency), deadline, options.timeoutMs)
  const worker = idle.pop() ?? start()
  const stop = new AbortController()
  let reusable = false
  try {
    const drawn = await new Promise<{ png: Uint8Array, tiles: number }>((resolve, reject) => {
      deadline.addEventListener('abort', () => reject(tooSlow(options.timeoutMs)), { once: true })
      worker.onerror = event => reject(new Error(`The static map worker failed: ${event.message || 'worker error'}`))
      worker.onmessage = (event: MessageEvent<StaticWorkerReply>) => {
        const message = event.data
        if (message.type === 'drawn')
          resolve({ png: message.png, tiles: message.tiles })
        else if (message.type === 'error')
          reject(new Error(message.message))
        else
          options.readTile(message.url, stop.signal).then(bytes => send(worker, { type: 'tile', id: message.id, bytes }), reject)
      }
      send(worker, { type: 'draw', request })
    })
    reusable = true
    return drawn
  }
  finally {
    stop.abort()
    // One that failed or ran out of time may still be drawing.
    if (reusable)
      idle.push(worker)
    else
      worker.terminate()
    release()
  }
}
