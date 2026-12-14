/**
 * What a scheduled check last alerted on, so it alerts when something changes
 * and not every five minutes in between (#96). It lives in the shared cache
 * (Redis in production): a deploy starts the app from a new release folder,
 * and state kept in a file there was forgotten on every deploy, which sent
 * the same alert again after each one.
 */

import { cache } from '@stacksjs/cache'

export interface AlertStateStore<T> {
  read: () => Promise<T | undefined>
  write: (state: T) => Promise<void>
}

/** Thirty days: a condition that lasts longer is alerted again, once a month. */
const KEEP_SECONDS = 30 * 24 * 3600

export function cachedAlertState<T>(name: string): AlertStateStore<T> {
  const key = `ops:alert-state:${name}`
  return {
    async read() {
      const stored = await cache.get<string>(key)
      if (typeof stored !== 'string') return undefined
      try { return JSON.parse(stored) as T }
      catch { return undefined }
    },
    async write(state) {
      await cache.set(key, JSON.stringify(state), KEEP_SECONDS)
    },
  }
}

/** A store held in memory, for tests and one-off runs. */
export function memoryAlertState<T>(initial?: T): AlertStateStore<T> & { current: () => T | undefined } {
  let state = initial
  return {
    async read() { return state },
    async write(next) { state = next },
    current: () => state,
  }
}
