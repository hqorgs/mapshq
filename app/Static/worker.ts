/**
 * The main thread's side of `static-map.worker.ts` (#165): a few workers kept
 * for reuse, a short queue in front of them, and a limit on the drawing itself.
 * Waiting has its own limit: maps asked for together would otherwise use up
 * their drawing time in the queue and fail one after another.
 */
import type { DrawRequest } from './draw'
import type { StaticWorkerReply, StaticWorkerRequest } from './static-map.worker'
import { ApiError } from '../Support/ApiError'

export interface DrawOptions {
  concurrency: number
  /** How many requests may wait for a turn; one more is refused at once. */
  maxWaiting: number
  /** How long a request waits for its turn. */
  waitMs: number
  /** How long one drawing may take, counted from its turn. */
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

const tooBusy = (): ApiError =>
  new ApiError('unavailable', 'Too many static maps are being drawn', { retryAfter: 5 })

/** Take a turn, or wait for one in line. */
async function turn({ concurrency, maxWaiting, waitMs }: DrawOptions): Promise<void> {
  if (busy < Math.max(1, concurrency)) {
    busy++
    return
  }
  if (queue.length >= maxWaiting)
    throw tooBusy()
  await new Promise<void>((resolve, reject) => {
    // The turn passes straight from the drawing that ends, so `busy` stands.
    const go = (): void => {
      clearTimeout(expiry)
      resolve()
    }
    const expiry = setTimeout(() => {
      queue.splice(queue.indexOf(go), 1)
      reject(tooBusy())
    }, waitMs)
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
  await turn(options)
  const deadline = AbortSignal.timeout(options.timeoutMs)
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
