/**
 * ADR 0002's degraded prefix index, answered by `prefix-index.worker.ts`
 * rather than on the main thread (#9, #41). The worker holds the read-only
 * `prefix-<release>.sqlite` handle; this facade posts each call to it and
 * waits at most `timeoutMs` for the answer, so a lookup stuck on the disk
 * is shed like a slow engine (`IndexTimeoutError`) and never holds up the
 * requests behind it. Each worker answers its calls in the order they are
 * sent, so the first can follow the constructor at once; `workers` of them
 * share the calls, so one slow lookup does not hold up all the others.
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

interface Waiting { resolve: (value: unknown) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }

/** One worker with a handle of its own on the file, and the calls it has not answered yet. */
class Lane {
  readonly waiting = new Map<number, Waiting>()
  failure: string | null = null
  private readonly worker: Worker
  private seq = 0

  constructor(file: string, release: string, opened: (file: PrefixWorkerOpened) => void = () => {}) {
    this.worker = new Worker(new URL('./prefix-index.worker.ts', import.meta.url).href)
    this.worker.onmessage = (event: MessageEvent<PrefixWorkerReply>) => {
      const waiting = this.waiting.get(event.data.req)
      if (!waiting) return // timed out already
      this.waiting.delete(event.data.req)
      clearTimeout(waiting.timer)
      if (event.data.type === 'ok') waiting.resolve(event.data.value)
      else waiting.reject(new (event.data.unavailable ? IndexUnavailableError : event.data.late ? IndexTimeoutError : Error)(event.data.message))
    }
    this.worker.onerror = event => this.fail(event.message || 'worker error')
    this.worker.addEventListener('close', () => this.fail('worker exited'))
    // Opening can take longer than a lookup: it gets no deadline, and the
    // calls after it wait their own.
    void this.call<PrefixWorkerOpened>({ type: 'open', file, release }, 0).then(opened).catch(() => {})
  }

  private fail(detail: string): void {
    this.failure = detail
    this.rejectAll(`Degraded prefix index worker failed: ${detail}`)
  }

  private rejectAll(message: string): void {
    for (const waiting of this.waiting.values()) {
      clearTimeout(waiting.timer)
      waiting.reject(new IndexUnavailableError(message))
    }
    this.waiting.clear()
  }

  call<T>(message: Call, timeoutMs: number): Promise<T> {
    const req = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const waiting = this.waiting.get(req)
        if (!waiting) return
        // Kept as the worker's until it answers: it may still be busy with this one.
        waiting.resolve = waiting.reject = () => {}
        reject(new IndexTimeoutError(`The degraded prefix index did not answer within ${timeoutMs} ms`))
      }, timeoutMs > 0 ? timeoutMs : 2 ** 31 - 1)
      this.waiting.set(req, { resolve: resolve as (value: unknown) => void, reject, timer })
      this.worker.postMessage({ ...message, req, ...(timeoutMs > 0 ? { deadline: Date.now() + timeoutMs * WORKER_SHARE } : {}) } as PrefixWorkerRequest)
    })
  }

  close(): void {
    this.rejectAll('Degraded prefix index is closed')
    this.worker.terminate()
  }
}

export class WorkerPrefixStreetIndex implements StreetIndex {
  readonly engine = 'sqlite-prefix'
  readonly streetsByDistance = true
  /** False until the file is open and known to be one that keeps it. */
  boundedReads = false
  private readonly lanes: Lane[]
  private closed = false

  /** `workers`: how many lookups may run at once. The first opens the file now, the others when every open one is busy. */
  constructor(private readonly file: string, private readonly release: string, private readonly timeoutMs: number, private readonly workers = 1) {
    this.lanes = [new Lane(file, release, (opened) => { this.boundedReads = opened.boundedReads })]
  }

  private get failure(): string | null {
    return this.lanes.every(lane => lane.failure) ? this.lanes[0]!.failure : null
  }

  /** The least busy worker, or one more when all are busy: a slow lookup then holds up only its own worker's calls. */
  private lane(): Lane | null {
    const working = this.lanes.filter(lane => !lane.failure)
    const idlest = working.sort((a, b) => a.waiting.size - b.waiting.size)[0]
    if (idlest && idlest.waiting.size > 0 && this.lanes.length < this.workers) {
      const next = new Lane(this.file, this.release)
      this.lanes.push(next)
      return next
    }
    return idlest ?? null
  }

  private call<T>(message: Call): Promise<T> {
    if (this.closed)
      return Promise.reject(new IndexUnavailableError('Degraded prefix index is closed'))
    const lane = this.lane()
    return lane
      ? lane.call<T>(message, this.timeoutMs)
      : Promise.reject(new IndexUnavailableError(`Degraded prefix index worker failed: ${this.failure}`))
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
