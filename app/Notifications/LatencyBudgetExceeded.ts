import type { NotificationPayload } from '@stacksjs/notifications'
import type { LoadReport } from '../Search/loadtest'

export interface LatencyBudgetAlert {
  baseUrl: string
  profile: string
  budget: { p50: number, p95: number }
  report: LoadReport
  failures: string[]
}

/** Team alert when a scheduled or CI load test exceeds the ADR 0001 latency budget (#61). */
export function latencyBudgetExceeded(alert: LatencyBudgetAlert): NotificationPayload {
  const { report, budget, failures } = alert
  // The budget is the API's own time when the API reported it (Server-Timing).
  const judged = report.server ?? report.latency
  const where = report.server ? 'in the API' : 'round trip'
  const stages = Object.entries(report.stages)
    .map(([name, p]) => `${name}: p50 ${p.p50.toFixed(1)} ms, p95 ${p.p95.toFixed(1)} ms`)
    .join('\n')

  return {
    subject: `MapsHQ latency budget exceeded (${alert.profile} on ${alert.baseUrl}): p50 ${judged.p50.toFixed(1)} ms, p95 ${judged.p95.toFixed(1)} ms ${where}`,
    body: [
      `Load test profile "${alert.profile}" against ${alert.baseUrl} exceeded the latency budget (p50 < ${budget.p50} ms, p95 < ${budget.p95} ms).`,
      `Summary: ${report.requests.toLocaleString('en-US')} requests at ${report.rps.achieved.toFixed(1)}/s (target ${report.rps.target}/s), p50 ${report.latency.p50.toFixed(1)} ms, p95 ${report.latency.p95.toFixed(1)} ms, p99 ${report.latency.p99.toFixed(1)} ms round trip, error rate ${(report.errorRate * 100).toFixed(2)}%, refused ${(report.refusedRate * 100).toFixed(2)}%.`,
      report.server ? `In the API (Server-Timing): p50 ${report.server.p50.toFixed(1)} ms, p95 ${report.server.p95.toFixed(1)} ms, p99 ${report.server.p99.toFixed(1)} ms.` : '',
      `Violations:\n- ${failures.join('\n- ')}`,
      stages ? `Per-stage timings:\n${stages}` : '',
    ].filter(Boolean).join('\n\n'),
    data: {
      baseUrl: alert.baseUrl,
      profile: alert.profile,
      p50: report.latency.p50,
      p95: report.latency.p95,
      p99: report.latency.p99,
      errorRate: report.errorRate,
      refusedRate: report.refusedRate,
      server: report.server,
      failures,
    },
  }
}
