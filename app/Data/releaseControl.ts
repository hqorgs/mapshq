/**
 * A replica's half of publishing one release to every box (#99, extending
 * #41). The primary (app/Data/remoteBox.ts) asks each replica to prepare the
 * release, which can take as long as an index import, so it runs as a queued
 * job (`PrepareReleaseJob`) whose state the primary reads back; once every box
 * is prepared, it asks each to switch, and to roll back if a sibling could not.
 *
 * Every route checks the replica secret (`MAPS_REPLICA_SECRET`), as the push
 * invalidation does.
 */

import type { PreparedRelease, PublishResult } from '../Search/publish'
import { cache } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { response } from '@stacksjs/router'
import { prepareRelease, preparedRelease, PublishError, rollbackRelease, switchRelease } from '../Search/publish'
import { readPointer, releaseDir } from '../Search/release'
import { REPLICA_SECRET_HEADER, verifyReplicaSecret } from '../Support/replicaCache'

export type PrepareStep = 'queued' | 'preparing' | 'prepared' | 'failed' | 'unknown'

export interface PrepareState {
  release: string
  state: PrepareStep
  /** Why it failed; null otherwise. */
  error: string | null
  /** When the state last changed, ISO 8601; null when unknown. */
  at: string | null
}

/** How long a prepare's state is remembered: a day covers the slowest import. */
const STATE_SECONDS = 24 * 60 * 60
/** This box's region: every box shares the primary's Redis over the private link (ADR 0002), so states are kept per box. */
export const boxRegion = (): string => String(config.mapshq.replica.region)
const stateKey = (release: string, region: string = boxRegion()): string => `release:prepare:${region}:${release}`

/** A release id a remote box may name, as a release directory accepts it. */
export function validRelease(raw: unknown): string | null {
  const release = typeof raw === 'string' ? raw.trim() : ''
  try {
    releaseDir(release)
    return release
  }
  catch {
    return null
  }
}

/** The answer to a request without the replica secret, or null when it carries it. */
export function refuseWithoutSecret(request: { headers: { get: (name: string) => string | null } }): Response | null {
  const secret = config.mapshq.replica.secret
  if (!secret)
    return response.json({ error: 'Release control is not configured on this box' }, 503)
  if (!verifyReplicaSecret(request.headers.get(REPLICA_SECRET_HEADER), secret))
    return response.json({ error: 'Unauthorized release control request' }, 401)
  return null
}

async function setState(release: string, state: PrepareStep, error: string | null = null): Promise<void> {
  await cache.set(stateKey(release), JSON.stringify({ state, error, at: new Date().toISOString() }), STATE_SECONDS)
}

/** Where a prepare stands on this box. A release prepared before (its directory says so) is `prepared`. */
export async function prepareState(release: string): Promise<PrepareState> {
  const raw = await cache.get(stateKey(release))
  if (raw) {
    try {
      const saved = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { state: PrepareStep, error: string | null, at: string | null }
      return { release, state: saved.state, error: saved.error ?? null, at: saved.at ?? null }
    }
    catch {}
  }
  return { release, state: await preparedRelease(release) ? 'prepared' : 'unknown', error: null, at: null }
}

/** Queue a prepare of `release` on this box (`POST /api/internal/release/prepare`). */
export async function queuePrepare(release: string): Promise<PrepareState> {
  await setState(release, 'queued')
  // Loaded here: the job module imports this one.
  const { default: PrepareReleaseJob } = await import('../Jobs/PrepareReleaseJob')
  await PrepareReleaseJob.dispatch({ release, region: boxRegion() })
  return await prepareState(release)
}

/**
 * Prepare `release` on this box, recording how it went: the job's work. Never
 * throws. A prepare queued by another box (`region`) is refused, not run here:
 * until a replica's site has its own queue (stacksjs/ts-cloud#275), a job a
 * replica queued can reach the primary's worker through the shared database,
 * and loading a release on the wrong box would switch nothing where it was
 * meant to. The box that queued it then reports the prepare as failed.
 */
export async function runPrepare(release: string, region: string = boxRegion()): Promise<PrepareState> {
  if (region !== boxRegion()) {
    const message = `the prepare queued on ${region} was taken by a worker on ${boxRegion()}; give each box its own release queue`
    log.error(`[publish] ${message}`)
    await cache.set(stateKey(release, region), JSON.stringify({ state: 'failed', error: message, at: new Date().toISOString() }), STATE_SECONDS)
    return { release, state: 'failed', error: message, at: new Date().toISOString() }
  }
  await setState(release, 'preparing')
  try {
    await prepareRelease(release)
    await setState(release, 'prepared')
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log.error(`[publish] preparing release ${release} on this box failed: ${message}`)
    await setState(release, 'failed', message)
  }
  return await prepareState(release)
}

/** Switch this box to `release`, which it must have prepared (`POST /api/internal/release/switch`). */
export async function switchToPrepared(release: string): Promise<PublishResult> {
  const prepared: PreparedRelease | null = await preparedRelease(release)
  if (!prepared)
    throw new PublishError(`release ${release} was not prepared on this box; nothing was switched`)
  return await switchRelease(prepared)
}

/**
 * Go back to `release`, the one the live release replaced, when a sibling box
 * could not switch (`POST /api/internal/release/rollback`).
 */
export async function rollBackTo(release: string): Promise<PublishResult> {
  const pointer = readPointer()
  if (pointer?.release === release)
    throw new PublishError(`release ${release} is already live on this box`)
  if (pointer?.previous?.release !== release)
    throw new PublishError(`release ${release} is not the one the live release replaced on this box; nothing was changed`)
  return await rollbackRelease()
}
