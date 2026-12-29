/**
 * The degraded prefix index (ADR 0002, `SqlitePrefixStreetIndex`) in a
 * worker of its own (#9, #41). bun:sqlite is synchronous, and during an
 * engine restart this index answers every request: on the API's main thread
 * each lookup that waited on the disk stopped every other request with it.
 * `WorkerPrefixStreetIndex` is the main thread's side.
 */
import type { NearestQuery, StreetHypothesis } from './StreetIndex'
import { SqlitePrefixStreetIndex } from './SqlitePrefixStreetIndex'

declare const self: Worker

/** `deadline` (epoch ms) is just before the caller stops waiting: a lookup still queued then is not run, and a search still running answers with what it has. */
export type PrefixWorkerRequest = { deadline?: number } & (
  | { type: 'open', req: number, file: string, release: string, queued: Int32Array<SharedArrayBuffer> }
  | { type: 'search', req: number, hypotheses: StreetHypothesis[], explain?: boolean }
  | { type: 'get', req: number, ids: string[] }
  | { type: 'nearest', req: number, query: NearestQuery }
  | { type: 'stats', req: number }
  | { type: 'health', req: number }
  | { type: 'close', req: number }
)

/** What `open` answers. */
export interface PrefixWorkerOpened { boundedReads: boolean }

export type PrefixWorkerReply =
  | { type: 'ok', req: number, value: unknown }
  | { type: 'error', req: number, message: string, unavailable: boolean, late: boolean }

let index: SqlitePrefixStreetIndex | null = null
let openError: string | null = null
/** How many calls wait for a worker, kept by the main thread. */
let queued: Int32Array<SharedArrayBuffer> | null = null
const othersWait = (): boolean => queued !== null && Atomics.load(queued, 0) > 0

function reply(message: PrefixWorkerReply): void {
  self.postMessage(message)
}

async function answer(msg: PrefixWorkerRequest): Promise<unknown> {
  if (msg.type === 'open') {
    queued = msg.queued
    try {
      index = SqlitePrefixStreetIndex.open(msg.file, msg.release)
      openError = null
    }
    catch (error) {
      openError = error instanceof Error ? error.message : String(error)
      throw error
    }
    return { boundedReads: index.boundedReads } satisfies PrefixWorkerOpened
  }
  if (msg.type === 'close') {
    index?.close()
    index = null
    return null
  }
  if (!index)
    throw Object.assign(new Error(openError ?? 'Degraded prefix index is not open'), { name: 'IndexUnavailableError' })
  switch (msg.type) {
    case 'search': return index.search(msg.hypotheses, { ...(msg.explain ? { explain: true } : {}), ...(msg.deadline !== undefined ? { deadline: msg.deadline } : {}), othersWait })
    case 'get': return index.get(msg.ids)
    case 'nearest': return index.nearest(msg.query)
    case 'stats': return index.stats()
    case 'health': return index.health()
  }
}

self.onmessage = (event: MessageEvent<PrefixWorkerRequest>) => {
  const msg = event.data
  // Its caller has been told already, and running it would make the next one late too.
  if (msg.deadline !== undefined && Date.now() > msg.deadline)
    return reply({ type: 'error', req: msg.req, message: 'The degraded prefix index was too busy to begin in time', unavailable: false, late: true })
  answer(msg).then(
    value => reply({ type: 'ok', req: msg.req, value }),
    (error: unknown) => reply({
      type: 'error',
      req: msg.req,
      message: error instanceof Error ? error.message : String(error),
      unavailable: (error as Error)?.name === 'IndexUnavailableError',
      late: (error as Error)?.name === 'IndexTimeoutError',
    }),
  )
}
