/**
 * A deliberate error, sent the way a failing request's error is sent: through
 * `report()` from `@stacksjs/logging`, which writes the error log line and
 * hands the error to every reporter `config/monitoring.ts` attached (#100).
 * After a deploy, `buddy maps:test-error` should put one `MapsTestError` in
 * BugHQ within a minute, tagged with the release, which proves the key, the
 * environment gate and the release tag at once.
 */

import { config } from '@stacksjs/config'
import { flushErrorReporters, reporters } from '@stacksjs/error-handling/reporters'
import { report } from '@stacksjs/logging'

/** The error `buddy maps:test-error` sends, by its own name so BugHQ groups every test under one issue. */
export class MapsTestError extends Error {
  override name = 'MapsTestError'
}

export interface TestErrorReceipt {
  /** Searchable in BugHQ: the error message ends with it. */
  marker: string
  /** The reporters the error went to, by name: `bughq` among them in production and staging. */
  reporters: string[]
  /** The release BugHQ tags it with (`APP_RELEASE`, or `BUGHQ_RELEASE`), or null when neither is set. */
  release: string | null
  /** Whether BugHQ was one of them. */
  bughq: boolean
}

/** What a BugHQ search finds one test by. */
function testMarker(now: Date): string {
  return `maps-test-${now.toISOString().replace(/\D/g, '').slice(0, 14)}-${crypto.randomUUID().slice(0, 8)}`
}

/**
 * Queue a job that fails on purpose. A worker takes it, so this proves the
 * worker's own path to BugHQ: the marker shows up there once the job's only
 * attempt has failed, with the job's name, id and queue.
 */
export async function queueTestError(now: Date = new Date()): Promise<string> {
  const marker = testMarker(now)
  const { default: ReportTestErrorJob } = await import('../Jobs/ReportTestErrorJob')
  await ReportTestErrorJob.dispatch({ marker })
  return marker
}

/** Send one test error to every attached reporter and wait until they have delivered it. */
export async function sendTestError(now: Date = new Date()): Promise<TestErrorReceipt> {
  const marker = testMarker(now)
  const names = reporters().map(reporter => reporter.name)
  const release = String(config.monitoring?.bughq?.release ?? '').trim() || null

  report(new MapsTestError(`Deliberate test error from buddy maps:test-error (${marker})`), {
    label: '[maps:test-error] deliberate test error',
    context: { test: true, marker, ...(release ? { release } : {}) },
  })
  await flushErrorReporters()

  return { marker, reporters: names, release, bughq: names.includes('bughq') }
}
