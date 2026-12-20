/**
 * Publishing one release to every serving box (#99, extending #41): this box
 * and each regional replica in `config.mapshq.replica.urls`. Every box
 * prepares the release (verify, load, canary) before any switches, then they
 * switch one after another, and a box that cannot switch sends those already
 * switched back to the release they replaced (app/Data/replicaPublish.ts).
 *
 * This box is driven in process; a replica over its release control routes
 * (app/Data/releaseControl.ts), signed with the replica secret. A prepare on a
 * replica runs as a queued job, which this side polls until it is done.
 */

import type { MultiBoxRolloutResult, ReplicaBox } from './replicaPublish'
import type { PreparedRelease, PublishOptions, PublishResult } from '../Search/publish'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { MAX_POINTER_SKEW_MS, publishToReplicas } from './replicaPublish'
import { rollBackTo } from './releaseControl'
import { prepareRelease, publishRelease, PublishError, pruneEngineReleases, switchRelease } from '../Search/publish'
import { readPointer } from '../Search/release'
import { configuredReplicaUrls, REPLICA_SECRET_HEADER } from '../Support/replicaCache'

export interface RemoteBoxOptions {
  secret: string
  fetch?: typeof fetch
  /** How often a replica's prepare is asked about (default 15 s). */
  pollMs?: number
  /** How long a replica may take to prepare (default 3 h, a full import and canary). */
  prepareTimeoutMs?: number
  /** How long one request may take (default 60 s; a switch waits for the API to confirm). */
  requestTimeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

export interface EveryBoxResult {
  /** What this box did. */
  result: PublishResult
  /** Each box's part; null when there are no replicas and only this box published. */
  rollout: MultiBoxRolloutResult | null
}

const sleepFor = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** This box, as one of the boxes a release goes to. */
export function localBox(options: PublishOptions = {}): ReplicaBox & { result: () => PublishResult | null } {
  let prepared: PreparedRelease | null = null
  let result: PublishResult | null = null
  return {
    id: 'primary',
    region: String(config.mapshq.replica.region),
    async prepare(release) {
      prepared = await prepareRelease(release, options)
    },
    async activate() {
      if (!prepared)
        throw new PublishError('this box was not prepared')
      result = await switchRelease(prepared, options)
      if (!result.confirmed && options.confirm !== false)
        throw new PublishError(`this box switched to ${result.release}, but its API did not confirm serving it`)
    },
    async rollback(previous) {
      await rollBackTo(previous)
    },
    result: () => result,
  }
}

/** A regional replica at `base` (its API origin), driven over its release control routes. */
export function remoteBox(base: string, options: RemoteBoxOptions): ReplicaBox {
  const origin = base.replace(/\/+$/, '')
  const doFetch = options.fetch ?? fetch
  const pollMs = options.pollMs ?? 15_000
  const prepareTimeoutMs = options.prepareTimeoutMs ?? 3 * 60 * 60 * 1000
  const requestTimeoutMs = options.requestTimeoutMs ?? 60_000
  const sleep = options.sleep ?? sleepFor

  async function call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    let res: Response
    try {
      res = await doFetch(`${origin}${path}`, {
        method,
        headers: { [REPLICA_SECRET_HEADER]: options.secret, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(requestTimeoutMs),
      })
    }
    catch (error) {
      throw new PublishError(`${origin} did not answer ${method} ${path}: ${error instanceof Error ? error.message : String(error)}`)
    }
    const data = await res.json().catch(() => ({})) as Record<string, unknown>
    if (!res.ok)
      throw new PublishError(`${origin} answered ${res.status} to ${method} ${path}${data.error ? `: ${String(data.error)}` : ''}`)
    return data
  }

  return {
    id: origin,
    region: origin,
    async prepare(release) {
      await call('POST', '/api/internal/release/prepare', { release })
      const deadline = Date.now() + prepareTimeoutMs
      for (;;) {
        const state = await call('GET', `/api/internal/release/prepare?release=${encodeURIComponent(release)}`)
        if (state.state === 'prepared')
          return
        if (state.state === 'failed')
          throw new PublishError(`${origin} could not prepare ${release}: ${String(state.error ?? 'no reason given')}`)
        if (state.state === 'unknown')
          throw new PublishError(`${origin} has no record of preparing ${release}; is its queue worker running?`)
        if (Date.now() >= deadline)
          throw new PublishError(`${origin} did not finish preparing ${release} within ${Math.round(prepareTimeoutMs / 60_000)} minutes`)
        await sleep(pollMs)
      }
    },
    async activate(release) {
      const result = await call('POST', '/api/internal/release/switch', { release })
      if (result.confirmed !== true)
        throw new PublishError(`${origin} switched to ${release}, but its API did not confirm serving it`)
    },
    async rollback(previous) {
      await call('POST', '/api/internal/release/rollback', { release: previous })
    },
  }
}

/**
 * `buddy maps:publish` and `PublishReleaseJob`: publish `release` to this box
 * and every configured replica, or to this box alone when there are none.
 * Throws a `PublishError` naming each box's failure when the release did not
 * go live everywhere; boxes already switched have then been sent back.
 */
export async function publishEverywhere(release: string, options: PublishOptions & { replicas?: RemoteBoxOptions & { urls?: readonly string[] } } = {}): Promise<EveryBoxResult> {
  const urls = options.replicas?.urls ?? configuredReplicaUrls()
  if (!urls.length)
    return { result: await publishRelease(release, options), rollout: null }

  const secret = options.replicas?.secret ?? config.mapshq.replica.secret
  if (!secret)
    throw new PublishError('replicas are configured (MAPS_REPLICA_URLS) but MAPS_REPLICA_SECRET is not set; nothing was published')

  const before = readPointer()
  const local = localBox(options)
  const boxes: ReplicaBox[] = [local, ...urls.map(url => remoteBox(url, { ...options.replicas, secret }))]
  log.info(`[publish] release ${release} goes to ${boxes.length} boxes: this one and ${urls.join(', ')}`)
  const rollout = await publishToReplicas(boxes, release, before?.release ?? null)
  const result = local.result()

  if (!rollout.ok || !result) {
    // A release this box prepared and did not keep is dropped again; a replica's goes on its next prune.
    await pruneEngineReleases().catch(() => [])
    const failures = rollout.boxes.filter(b => b.error).map(b => `${b.id}: ${b.error}`)
    const outcome = rollout.rolledBack ? `the boxes that had switched went back to ${before?.release}` : 'no box was switched'
    throw new PublishError(`release ${release} did not go live on every box (${outcome}): ${failures.join('; ') || 'unknown failure'}`)
  }
  if (!rollout.withinConsistencyWindow)
    log.warn(`[publish] the boxes switched to ${release} ${Math.round(rollout.pointerSkewMs / 1000)} s apart, over the ${MAX_POINTER_SKEW_MS / 1000} s window`)
  return { result, rollout }
}
