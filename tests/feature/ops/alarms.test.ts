import { describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import { alertFromSnsNotification } from '../../../app/Ops/alarmMessages'
import { raiseAlert } from '../../../app/Ops/alerts'
import { infrastructureAlertPayload } from '../../../app/Notifications/InfrastructureAlert'

const cpuAlarm = JSON.stringify({
  AlarmName: 'mapshq-production-box-cpu',
  AlarmDescription: 'mapshq/production: CPU on i-06d547dac57cbc51e at or above 85% for 10 minutes',
  NewStateValue: 'ALARM',
  OldStateValue: 'OK',
  NewStateReason: 'Threshold Crossed: 2 datapoints were greater than or equal to the threshold (85.0).',
  StateChangeTime: '2026-12-11T20:00:00.000+0000',
  Region: 'US East (N. Virginia)',
})

describe('alarm-topic messages (#96)', () => {
  it('turns a CloudWatch alarm into an alert with its runbook, and its recovery into good news', () => {
    const alert = alertFromSnsNotification('ALARM: "mapshq-production-box-cpu"', cpuAlarm)!
    expect(alert).toMatchObject({ source: 'cloudwatch', state: 'alarm', name: 'mapshq-production-box-cpu', runbook: 'alerts.md#cpu' })
    expect(alert.detail.join('\n')).toContain('Threshold Crossed')

    const ok = alertFromSnsNotification(undefined, cpuAlarm.replace('"NewStateValue":"ALARM","OldStateValue":"OK"', '"NewStateValue":"OK","OldStateValue":"ALARM"'))!
    expect(ok.state).toBe('ok')
    expect(alertFromSnsNotification(undefined, cpuAlarm.replace('"NewStateValue":"ALARM"', '"NewStateValue":"INSUFFICIENT_DATA"'))).toBeNull()
  })

  it('recognizes a budget notification and which budget it is', () => {
    const alert = alertFromSnsNotification('AWS Budgets: ts-cloud-mapshq.build-region has exceeded your alert threshold', [
      'AWS Budget Notification December 11, 2026',
      'AWS Account 703490717390',
      '',
      'Dear AWS Customer,',
      '',
      'You requested that we alert you when the ACTUAL Cost associated with your ts-cloud-mapshq.build-region budget is greater than $7.50 for the current month.',
      '',
      'Budget Name: ts-cloud-mapshq.build-region',
    ].join('\n'))!
    expect(alert).toMatchObject({ source: 'budget', state: 'alarm', name: 'ts-cloud-mapshq.build-region', runbook: 'alerts.md#build-region-budget' })
  })

  it('mails and posts every alert and reports only the ones in alarm to BugHQ', async () => {
    const mailed: string[] = []
    const posted: string[] = []
    const reported: string[] = []
    const deps = {
      mail: async (_to: string, payload: ReturnType<typeof infrastructureAlertPayload>) => { mailed.push(payload.subject); return true },
      post: async (alert: { title: string, state: string }) => { posted.push(`${alert.state} ${alert.title}`); return true },
      report: (error: Error) => { reported.push(error.message) },
    }
    const alarm = alertFromSnsNotification(undefined, cpuAlarm)!
    const { config } = await import('@stacksjs/config')
    const previous = config.mapshq.ops.email
    config.mapshq.ops.email = 'ops@mapshq.test'
    try {
      expect(await raiseAlert(alarm, deps)).toEqual({ mailed: true, posted: true, reported: true })
      expect(await raiseAlert({ ...alarm, state: 'ok' }, deps)).toEqual({ mailed: true, posted: true, reported: false })
    }
    finally {
      config.mapshq.ops.email = previous
    }
    expect(mailed[0]).toStartWith('[MapsHQ ALERT] mapshq-production-box-cpu')
    expect(mailed[1]).toStartWith('[MapsHQ RESOLVED]')
    expect(posted).toEqual([`alarm ${alarm.title}`, `ok ${alarm.title}`])
    expect(reported).toEqual([alarm.title])
  })

  it('refuses a message SNS did not sign', async () => {
    const res = await http.post('/api/ops/alarms', { body: {
      Type: 'Notification',
      MessageId: 'm-1',
      TopicArn: 'arn:aws:sns:us-east-1:703490717390:mapshq-production-alarms',
      Message: cpuAlarm,
      Timestamp: new Date().toISOString(),
      SignatureVersion: '1',
      Signature: 'bm90IGEgc2lnbmF0dXJl',
      SigningCertURL: 'https://attacker.example/cert.pem',
    } })
    expect(res.status).toBe(403)
  })
})

describe('host memory and disk (#96)', () => {
  const { diskReading, hostAlerts, memoryReading } = require('../../../app/Ops/hostResources') as typeof import('../../../app/Ops/hostResources')

  it('reads memory as the kernel counts it and disks as df does', () => {
    const memory = memoryReading('MemTotal:       32000000 kB\nMemFree:          500000 kB\nMemAvailable:    2000000 kB\n', 90)!
    expect(memory.percent).toBe(93.8)
    const disk = diskReading('/data', { blocks: 1000, bfree: 150, bavail: 100, bsize: 4096 }, 80)
    expect(disk.percent).toBe(89.5)
  })

  it('raises once when a resource crosses its threshold and once when it recovers', () => {
    const over = [{ resource: '/data', percent: 85, threshold: 80, detail: '' }]
    const first = hostAlerts(over, {})
    expect(first.alerts.map(a => [a.name, a.state])).toEqual([['host-disk-data', 'alarm']])
    expect(hostAlerts(over, first.state).alerts).toEqual([])
    const recovered = hostAlerts([{ ...over[0]!, percent: 60 }], first.state)
    expect(recovered.alerts.map(a => a.state)).toEqual(['ok'])
  })
})
