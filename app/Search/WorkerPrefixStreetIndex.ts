/**
 * ADR 0002's degraded prefix index, answered by `prefix-index.worker.ts`
 * rather than on the main thread (#9, #41). The worker holds the read-only
 * `prefix-<release>.sqlite` handle; this facade posts each call to it and
 * waits at most `timeoutMs` for the answer, so a lookup stuck on the disk
 * is shed like a slow engine (`IndexTimeoutError`) and never holds up the
 * requests behind it. Calls queue in the worker in the order they are sent,
 * so the first can follow the constructor at once.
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
import type { PrefixWorkerReply, PrefixWorkerRequest } from './prefix-index.worker'
import { IndexTimeoutError, IndexUnavailableError } from './StreetIndex'

type Call = PrefixWorkerRequest extends infer R ? R extends { req: number } ? Omit<R, 'req' | 'deadline'> : never : never

interface Waiting { resolve: (value: unknown) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }

export class WorkerPrefixStreetIndex implements StreetIndex {
  readonly engine = 'sqlite-prefix'
  readonly streetsByDistance = true
  private readonly worker: Worker
  private readonly waiting = new Map<number, Waiting>()
  private seq = 0
  private closed = false
  private failure: string | null = null

  constructor(file: string, private readonly release: string, private readonly timeoutMs: number) {
    this.worker = new Worker(new URL('./prefix-index.worker.ts', import.meta.url).href)
    this.worker.onmessage = (event: MessageEvent<PrefixWorkerReply>) => {
      const waiting = this.waiting.get(event.data.req)
      if (!waiting) return // timed out already
      this.waiting.delete(event.data.req)
      clearTimeout(waiting.timer)
      if (event.data.type === 'ok') waiting.resolve(event.data.value)
      else waiting.reject(event.data.unavailable ? new IndexUnavailableError(event.data.message) : new Error(event.data.message))
    }
    const fail = (detail: string): void => {
      this.failure = detail
      for (const waiting of this.waiting.values()) {
        clearTimeout(waiting.timer)
        waiting.reject(new IndexUnavailableError(`Degraded prefix index worker failed: ${detail}`))
      }
      this.waiting.clear()
    }
    this.worker.onerror = event => fail(event.message || 'worker error')
    this.worker.addEventListener('close', () => fail('worker exited'))
    // Opening can take longer than a lookup: it gets no deadline, and the
    // calls after it wait their own.
    void this.call({ type: 'open', file, release }, 0).catch(() => {})
  }

  private call<T>(message: Call, timeoutMs = this.timeoutMs): Promise<T> {
    if (this.closed)
      return Promise.reject(new IndexUnavailableError('Degraded prefix index is closed'))
    if (this.failure)
      return Promise.reject(new IndexUnavailableError(`Degraded prefix index worker failed: ${this.failure}`))
    const req = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.waiting.delete(req)) return
        reject(new IndexTimeoutError(`The degraded prefix index did not answer within ${timeoutMs} ms`))
      }, timeoutMs > 0 ? timeoutMs : 2 ** 31 - 1)
      this.waiting.set(req, { resolve: resolve as (value: unknown) => void, reject, timer })
      this.worker.postMessage({ ...message, req, ...(timeoutMs > 0 ? { deadline: Date.now() + timeoutMs } : {}) } as PrefixWorkerRequest)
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
    for (const waiting of this.waiting.values()) {
      clearTimeout(waiting.timer)
      waiting.reject(new IndexUnavailableError('Degraded prefix index is closed'))
    }
    this.waiting.clear()
    this.worker.terminate()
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
