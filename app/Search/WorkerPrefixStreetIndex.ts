/**
 * ADR 0002's degraded prefix index, answered by `prefix-index.worker.ts`
 * rather than on the main thread (#9, #41). The worker holds the read-only
 * `prefix-<release>.sqlite` handle; this facade posts each call to it and
 * waits at most `timeoutMs` for the answer, so a lookup stuck on the disk
 * is shed like a slow engine (`IndexTimeoutError`) and never holds up the
 * requests behind it. `workers` of them take the calls from one queue, each
 * the next as soon as it is free, so one slow lookup holds up no other while
 * a worker is left. When all are busy the running searches are told that
 * others wait, and stop once they have something and their share of the time.
 */
import type {
  ImportResult,
  IndexHealth,
  IndexStats,
  NearestQuery,
  SearchOptions,
  StreetDocument,
  StreetHit,
  StreetHypothesis,
  StreetIndex,
} from './StreetIndex'
import type { PrefixWorkerOpened, PrefixWorkerReply, PrefixWorkerRequest } from './prefix-index.worker'
import { IndexTimeoutError, IndexUnavailableError } from './StreetIndex'

type Call = PrefixWorkerRequest extends infer R ? R extends { req: number } ? Omit<R, 'req' | 'deadline'> : never : never

/** The part of a call's time its worker may use: what it has found by then still has to be read and sent before the caller leaves. */
const WORKER_SHARE = 0.85

interface Queued { message: Call, deadline?: number, resolve: (value: unknown) => void, reject: (error: Error) => void }

/** One worker with a handle of its own on the file, and the call it is answering. */
class Lane {
  failure: string | null = null
  private readonly worker: Worker
  private seq = 0
  private running: Queued | null = null

  /** `queued` is the number of calls that wait for a worker; `freed` is called when this one can take the next, or never will again. */
  constructor(file: string, release: string, queued: Int32Array<SharedArrayBuffer>, private readonly freed: () => void, opened: (file: PrefixWorkerOpened) => void = () => {}) {
    this.worker = new Worker(new URL('./prefix-index.worker.ts', import.meta.url).href)
    this.worker.onmessage = (event: MessageEvent<PrefixWorkerReply>) => {
      const { running } = this
      if (!running || event.data.req !== this.seq) return
      this.running = null
      if (event.data.type === 'ok') running.resolve(event.data.value)
      else running.reject(new (event.data.unavailable ? IndexUnavailableError : event.data.late ? IndexTimeoutError : Error)(event.data.message))
      this.freed()
    }
    this.worker.onerror = event => this.fail(event.message || 'worker error')
    this.worker.addEventListener('close', () => this.fail('worker exited'))
    // Opening can take longer than a lookup: it gets no deadline, and the calls that wait for it have their own.
    this.run({ message: { type: 'open', file, release, queued }, resolve: value => opened(value as PrefixWorkerOpened), reject: () => {} })
  }

  get free(): boolean {
    return !this.failure && !this.running
  }

  private fail(detail: string): void {
    if (this.failure) return
    this.failure = detail
    this.stop(`Degraded prefix index worker failed: ${detail}`)
    this.freed()
  }

  private stop(message: string): void {
    this.running?.reject(new IndexUnavailableError(message))
    this.running = null
  }

  /** The worker is busy with a call until it has answered it, whether or not its caller still waits. */
  run(call: Queued): void {
    this.running = call
    this.worker.postMessage({ ...call.message, req: ++this.seq, ...(call.deadline !== undefined ? { deadline: call.deadline } : {}) } as PrefixWorkerRequest)
  }

  close(): void {
    this.stop('Degraded prefix index is closed')
    this.worker.terminate()
  }
}

export class WorkerPrefixStreetIndex implements StreetIndex {
  readonly engine = 'sqlite-prefix'
  readonly streetsByDistance = true
  /** False until the file is open and known to be one that keeps it. */
  boundedReads = false
  private readonly lanes: Lane[] = []
  private readonly queue: Queued[] = []
  /** The queue's length, where the workers see it while they search. */
  private readonly queued = new Int32Array(new SharedArrayBuffer(4))
  private closed = false

  /** `workers`: how many lookups may run at once. The first opens the file now, the others when every open one is busy. */
  constructor(private readonly file: string, private readonly release: string, private readonly timeoutMs: number, private readonly workers = 1) {
    this.addLane((opened) => { this.boundedReads = opened.boundedReads })
  }

  private get failure(): string | null {
    return this.lanes.every(lane => lane.failure) ? this.lanes[0]!.failure : null
  }

  private addLane(opened?: (file: PrefixWorkerOpened) => void): void {
    this.lanes.push(new Lane(this.file, this.release, this.queued, () => this.next(), opened))
  }

  /** Gives the calls that wait to the workers that are free. */
  private next(): void {
    for (let lane = this.lanes.find(lane => lane.free); lane && this.queue.length; lane = this.lanes.find(lane => lane.free))
      lane.run(this.queue.shift()!)
    if (this.failure) {
      for (const call of this.queue.splice(0))
        call.reject(new IndexUnavailableError(`Degraded prefix index worker failed: ${this.failure}`))
    }
    Atomics.store(this.queued, 0, this.queue.length)
  }

  private call<T>(message: Call): Promise<T> {
    if (this.closed)
      return Promise.reject(new IndexUnavailableError('Degraded prefix index is closed'))
    if (this.failure)
      return Promise.reject(new IndexUnavailableError(`Degraded prefix index worker failed: ${this.failure}`))
    const { timeoutMs } = this
    return new Promise<T>((resolve, reject) => {
      const call: Queued = { message, resolve: resolve as (value: unknown) => void, reject, ...(timeoutMs > 0 ? { deadline: Date.now() + timeoutMs * WORKER_SHARE } : {}) }
      if (timeoutMs > 0) {
        const timer = setTimeout(() => {
          const waits = this.queue.indexOf(call)
          if (waits >= 0) this.queue.splice(waits, 1)
          Atomics.store(this.queued, 0, this.queue.length)
          reject(new IndexTimeoutError(`The degraded prefix index did not answer within ${timeoutMs} ms`))
        }, timeoutMs)
        call.resolve = (value) => { clearTimeout(timer); resolve(value as T) }
        call.reject = (error) => { clearTimeout(timer); reject(error) }
      }
      this.queue.push(call)
      if (!this.lanes.some(lane => lane.free) && this.lanes.length < this.workers)
        this.addLane()
      this.next()
    })
  }

  search(hypotheses: StreetHypothesis[], options: SearchOptions = {}): Promise<StreetHit[][]> {
    return this.call({ type: 'search', hypotheses, ...(options.explain ? { explain: true } : {}) })
  }

  get(ids: readonly string[]): Promise<StreetDocument[]> {
    return this.call({ type: 'get', ids: [...ids] })
  }

  nearest(query: NearestQuery): Promise<StreetHit[]> {
    return this.call({ type: 'nearest', query })
  }

  async health(): Promise<IndexHealth> {
    if (this.closed || this.failure)
      return { ok: false, ready: false, detail: this.failure ?? 'closed' }
    return this.call<IndexHealth>({ type: 'health' }).catch(error => ({ ok: false, ready: false, detail: (error as Error).message }))
  }

  async stats(): Promise<IndexStats> {
    if (this.closed || this.failure)
      return { activeRelease: null, releases: [], documents: 0 }
    return this.call<IndexStats>({ type: 'stats' }).catch(() => ({ activeRelease: this.release, releases: [this.release], documents: 0 }))
  }

  /** Stop the worker; calls still waiting answer unavailable. */
  close(): void {
    if (this.closed)
      return
    this.closed = true
    for (const call of this.queue.splice(0))
      call.reject(new IndexUnavailableError('Degraded prefix index is closed'))
    for (const lane of this.lanes)
      lane.close()
  }

  pin(): StreetIndex {
    return this
  }

  async createRelease(): Promise<void> {
    throw new Error('The degraded prefix index is read-only; build it with buildPrefixIndex()')
  }

  async import(): Promise<ImportResult> {
    throw new Error('The degraded prefix index is read-only; build it with buildPrefixIndex()')
  }

  async activate(): Promise<void> {}

  async drop(): Promise<void> {
    throw new Error('The degraded prefix index is read-only; remove the file directly')
  }
}
