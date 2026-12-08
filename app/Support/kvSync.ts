/**
 * Keep a Workers KV namespace in line with what the database says it should
 * hold, writing only what changed (#159, #62).
 *
 * The key stores Cloudflare Workers check MapsHQ keys against (the tiles
 * Worker's, app/Tiles/keyStatus.ts, and the API edge Worker's,
 * app/Edge/keyStore.ts) are published this way. Each entry carries a
 * fingerprint of its value in its KV metadata, so a run compares the listing
 * with the desired entries, writes the ones that are new or changed, and
 * deletes the ones that should no longer be there. Only names the store
 * `manages` are touched; anything else in the namespace is left alone.
 */

import type { KvEntry, KvKey, KvProvider } from '@stacksjs/ts-cloud/kv'
import { createHash } from 'node:crypto'

/** One entry a namespace should hold. */
export interface DesiredKvEntry {
  /** The value written. */
  value: string
  /** The value's fingerprint, kept in the entry's metadata. */
  fingerprint: string
  /** When the entry stops being valid, in Unix milliseconds: KV drops it then, even if no run happens. */
  expires?: number
}

export interface KvSyncResult {
  /** Entries written because they were new or had changed. */
  written: number
  /** Entries already correct. */
  unchanged: number
  /** Entries deleted because they should no longer be there. */
  removed: number
}

/** KV refuses an expiry less than this far ahead. */
const KV_MIN_EXPIRY_SECONDS = 60

/** A value's fingerprint: 16 hex characters of its SHA-256. */
export function kvFingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16)
}

/** What a run would change: entries to write, names to delete, and how many were already right. */
export function diffKvEntries(
  desired: Map<string, DesiredKvEntry>,
  current: KvKey[],
  manages: (name: string) => boolean,
  now: Date = new Date(),
): { put: KvEntry[], remove: string[], unchanged: number } {
  const published = new Map<string, string | undefined>()
  for (const key of current) {
    if (manages(key.name))
      published.set(key.name, (key.metadata as { v?: string } | undefined)?.v)
  }

  const put: KvEntry[] = []
  let unchanged = 0
  for (const [name, entry] of desired) {
    if (published.get(name) === entry.fingerprint) {
      unchanged++
      continue
    }
    const expiration = entry.expires === undefined ? undefined : Math.floor(entry.expires / 1000)
    put.push({
      key: name,
      value: entry.value,
      metadata: { v: entry.fingerprint },
      // KV drops the entry itself at its expiry. Workers check the value's
      // own expiry too, so one KV would refuse (under a minute ahead) is
      // simply left to the value.
      ...(expiration !== undefined && expiration >= Math.floor(now.getTime() / 1000) + KV_MIN_EXPIRY_SECONDS ? { expiration } : {}),
    })
  }
  const remove = [...published.keys()].filter(name => !desired.has(name))
  return { put, remove, unchanged }
}

/** Namespace ids by title, looked up (and created if missing) once per process. */
const namespaceIds = new Map<string, string>()

/** Forget the cached namespace ids (tests). */
export function clearKvNamespaceCache(): void {
  namespaceIds.clear()
}

/**
 * Bring namespace `title` in line with `desired`. Safe to run concurrently and
 * repeatedly: the last run to finish leaves the namespace as `desired` was
 * when it started.
 */
export async function syncKvNamespace(
  kv: KvProvider,
  title: string,
  desired: Map<string, DesiredKvEntry> | (() => Promise<Map<string, DesiredKvEntry>>),
  manages: (name: string) => boolean,
  now: Date = new Date(),
): Promise<KvSyncResult> {
  let namespaceId = namespaceIds.get(title)
  if (!namespaceId) {
    const { namespace } = await kv.ensureNamespace(title)
    namespaceId = namespace!.id
    namespaceIds.set(title, namespaceId)
  }

  try {
    const [wanted, current] = await Promise.all([
      typeof desired === 'function' ? desired() : desired,
      kv.listKeys(namespaceId),
    ])
    const { put, remove, unchanged } = diffKvEntries(wanted, current, manages, now)
    if (put.length)
      await kv.putMany(namespaceId, put)
    if (remove.length)
      await kv.deleteMany(namespaceId, remove)
    return { written: put.length, unchanged, removed: remove.length }
  }
  catch (error) {
    // The namespace may have been deleted and created again under the same
    // title: the job's retry looks the id up afresh rather than repeating it.
    namespaceIds.delete(title)
    throw error
  }
}
