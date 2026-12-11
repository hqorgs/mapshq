/**
 * What an SNS message on the alarm topic means (#96): a CloudWatch alarm
 * changing state, an AWS budget crossing a threshold, or something else
 * published there. Pure, so every shape is tested without AWS.
 */

import type { InfrastructureAlert } from '../Notifications/InfrastructureAlert'

/** The runbook anchor of each alarm config/cloud.ts declares, by name suffix. */
const ALARM_RUNBOOKS: Record<string, string> = {
  'instance-status-check': 'alerts.md#instance-status-check',
  'system-status-check': 'alerts.md#system-status-check',
  'cpu': 'alerts.md#cpu',
  'network-out': 'alerts.md#network-out',
}

interface CloudWatchAlarmMessage {
  AlarmName: string
  AlarmDescription?: string | null
  NewStateValue: 'ALARM' | 'OK' | 'INSUFFICIENT_DATA'
  OldStateValue?: string
  NewStateReason?: string
  StateChangeTime?: string
  Region?: string
}

function cloudWatchAlarm(text: string): CloudWatchAlarmMessage | null {
  try {
    const parsed = JSON.parse(text) as Partial<CloudWatchAlarmMessage>
    return typeof parsed?.AlarmName === 'string' && typeof parsed.NewStateValue === 'string' ? parsed as CloudWatchAlarmMessage : null
  }
  catch {
    return null
  }
}

/** The alert an SNS notification on the alarm topic raises, or null for one that raises none. */
export function alertFromSnsNotification(subject: string | undefined, message: string): InfrastructureAlert | null {
  const alarm = cloudWatchAlarm(message)
  if (alarm) {
    // INSUFFICIENT_DATA after an ALARM is not a recovery; the status checks
    // treat missing data as breaching, so a silent box still alarms.
    if (alarm.NewStateValue === 'INSUFFICIENT_DATA') return null
    const suffix = Object.keys(ALARM_RUNBOOKS).find(key => alarm.AlarmName.endsWith(`-${key}`))
    const ok = alarm.NewStateValue === 'OK'
    return {
      source: 'cloudwatch',
      state: ok ? 'ok' : 'alarm',
      name: alarm.AlarmName,
      title: ok ? `${alarm.AlarmName} is OK again` : `${alarm.AlarmName}: ${alarm.AlarmDescription || 'in alarm'}`,
      detail: [
        `CloudWatch alarm ${alarm.AlarmName} went from ${alarm.OldStateValue ?? 'unknown'} to ${alarm.NewStateValue}${alarm.StateChangeTime ? ` at ${alarm.StateChangeTime}` : ''}${alarm.Region ? ` (${alarm.Region})` : ''}.`,
        ...(alarm.AlarmDescription ? [alarm.AlarmDescription] : []),
        ...(alarm.NewStateReason ? ['', `Reason: ${alarm.NewStateReason}`] : []),
      ],
      runbook: suffix ? ALARM_RUNBOOKS[suffix]! : 'alerts.md',
      data: { alarm: alarm.AlarmName, newState: alarm.NewStateValue, oldState: alarm.OldStateValue ?? null },
    }
  }

  // AWS Budgets publishes plain text: "AWS Budget Notification ...", naming
  // the budget on a line of its own.
  if (/^AWS Budget/i.test(message.trim()) || /^AWS Budgets:/i.test(subject ?? '')) {
    const budget = /Budget Name:\s*(\S+)/i.exec(message)?.[1] ?? /AWS Budgets:\s*(\S+)/i.exec(subject ?? '')?.[1] ?? 'budget'
    return {
      source: 'budget',
      state: 'alarm',
      name: budget,
      title: subject?.trim() || `AWS budget ${budget} crossed a threshold`,
      detail: message.trim().split('\n').map(line => line.trimEnd()).filter((line, i, lines) => line || lines[i - 1]),
      runbook: budget.endsWith('.build-region') ? 'alerts.md#build-region-budget' : 'alerts.md#monthly-budget',
      data: { budget },
    }
  }

  return {
    source: 'sns',
    state: 'alarm',
    name: 'alarm-topic',
    title: subject?.trim() || 'A message on the alarm topic',
    detail: [message.trim().slice(0, 4000)],
    runbook: 'alerts.md',
  }
}
