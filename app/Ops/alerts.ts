/**
 * Infrastructure alerts (#95, #96): every CloudWatch alarm, budget threshold
 * and failed backup goes the same two ways, mailed to ops through CommsHQ and
 * reported to BugHQ beside the application's errors.
 */

import type { InfrastructureAlert } from '../Notifications/InfrastructureAlert'
import { config } from '@stacksjs/config'
import { flushErrorReporters } from '@stacksjs/error-handling/reporters'
import { log, report } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import { infrastructureAlertPayload } from '../Notifications/InfrastructureAlert'

export class InfrastructureAlertError extends Error {
  override name = 'InfrastructureAlertError'
}

export interface AlertDelivery {
  mailed: boolean
  reported: boolean
}

export interface RaiseAlertDeps {
  mail?: (to: string, payload: ReturnType<typeof infrastructureAlertPayload>) => Promise<boolean>
  report?: (error: Error, context: Record<string, unknown>) => void | Promise<void>
}

async function mailOps(to: string, payload: ReturnType<typeof infrastructureAlertPayload>): Promise<boolean> {
  const results = await notify({ email: to }, payload, ['email'], { ignorePreferences: true })
  return results.some(r => r.success)
}

async function reportToBugHq(error: Error, context: Record<string, unknown>): Promise<void> {
  report(error, { label: `[ops] ${error.message}`, context })
  await flushErrorReporters()
}

/**
 * Mail and report one alert. A cleared alarm is mailed and not reported: it
 * is good news, not an error. Neither way failing stops the other.
 */
export async function raiseAlert(alert: InfrastructureAlert, deps: RaiseAlertDeps = {}): Promise<AlertDelivery> {
  const payload = infrastructureAlertPayload(alert)
  const to = config.mapshq.ops.email
  let mailed = false
  if (!to) {
    log.warn(`[ops] ${payload.subject} (MAPS_OPS_EMAIL is not set, so it was not mailed)`)
  }
  else {
    mailed = await (deps.mail ?? mailOps)(to, payload).catch((error) => {
      log.error(`[ops] mailing "${payload.subject}" failed`, error)
      return false
    })
  }

  let reported = false
  if (alert.state === 'alarm') {
    const error = new InfrastructureAlertError(alert.title)
    try {
      await (deps.report ?? reportToBugHq)(error, { source: alert.source, name: alert.name, detail: alert.detail, runbook: alert.runbook, ...alert.data })
      reported = true
    }
    catch (failure) {
      log.error(`[ops] reporting "${alert.title}" to BugHQ failed`, failure)
    }
  }
  return { mailed, reported }
}

/**
 * The scheduler's failure hook for a backup task: the command's output is
 * the evidence, so its last lines go in the alert.
 */
export function backupFailureAlert(task: string, command: string): (error: Error, output?: string) => Promise<void> {
  return async (error, output) => {
    const tail = String(output ?? '').trim().split('\n').slice(-20)
    await raiseAlert({
      source: 'backup',
      state: 'alarm',
      name: task,
      title: `${task} failed`,
      detail: [
        `\`${command}\` failed on ${new Date().toISOString()}: ${error.message}`,
        ...(tail.length && tail[0] ? ['', 'Last output:', ...tail.map(line => `  ${line}`)] : []),
      ],
      runbook: 'restore.md#when-a-backup-or-restore-test-fails',
      data: { command },
    })
  }
}
