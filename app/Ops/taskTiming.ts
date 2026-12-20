import { log } from '@stacksjs/logging'

/**
 * An info line when a scheduled task finishes, with how long it ran (#102):
 * the backups and the restore test go to LogHQ beside the index builds and
 * release swaps, so the incident log shows how long each one took. The
 * scheduler's own hooks carry no duration, so `before` starts the clock and
 * `onSuccess` reads it; failures already alert through `backupFailureAlert`.
 */
export function timedTask(task: string, now: () => number = () => performance.now()): { before: () => void, onSuccess: () => void } {
  let started: number | null = null
  return {
    before: () => {
      started = now()
    },
    onSuccess: () => {
      const took = started === null ? null : (now() - started) / 1000
      started = null
      log.info(`[scheduler] ${task} finished${took === null ? '' : ` in ${took.toFixed(1)} s`}`)
    },
  }
}
