import { describe, expect, it } from 'bun:test'
import { typesenseMemoryAlertPayload } from '../../../app/Notifications/TypesenseMemoryAlert'
import {
  checkTypesenseMemory,
  DEFAULT_TYPESENSE_BUDGET_BYTES,
  evaluateTypesenseMemory,
} from '../../../app/Support/typesenseMemory'

const GiB = 1024 * 1024 * 1024

describe('Typesense resident memory monitor and alerts (#96)', () => {
  it('stays ok under 80%, warns at 80%, and alerts critical at 90% (well before 3.3 GiB memoryHigh)', () => {
    const ok = evaluateTypesenseMemory({ residentBytes: 1.8 * GiB })
    expect(ok.severity).toBe('ok')
    expect(ok.percentUsed).toBe(60)

    const warn = evaluateTypesenseMemory({ residentBytes: 2.45 * GiB })
    expect(warn.severity).toBe('warning')
    expect(warn.percentUsed).toBeGreaterThanOrEqual(80)
    expect(warn.residentBytes).toBeLessThan(3.3 * GiB)

    const crit = evaluateTypesenseMemory({ residentBytes: 2.75 * GiB })
    expect(crit.severity).toBe('critical')
    expect(crit.percentUsed).toBeGreaterThanOrEqual(90)
    expect(crit.residentBytes).toBeLessThan(3.3 * GiB)

    const payload = typesenseMemoryAlertPayload(crit)
    expect(payload.subject).toContain('CRITICAL')
    expect(payload.body).toContain('docs/runbooks/alerts.md')
    expect(payload.data?.kind).toBe('typesense_memory_alert')
  })

  it('dispatches no alert when healthy and triggers alert callback when exceeding budget threshold', async () => {
    const alerts: Array<{ severity: string, subject: string }> = []

    const healthy = await checkTypesenseMemory({
      residentBytes: 1.5 * GiB,
      budgetBytes: DEFAULT_TYPESENSE_BUDGET_BYTES,
      onAlert: (ev, payload) => { alerts.push({ severity: ev.severity, subject: String(payload.subject) }) },
    })
    expect(healthy?.severity).toBe('ok')
    expect(alerts).toEqual([])

    const breached = await checkTypesenseMemory({
      residentBytes: 2.8 * GiB,
      budgetBytes: DEFAULT_TYPESENSE_BUDGET_BYTES,
      onAlert: (ev, payload) => { alerts.push({ severity: ev.severity, subject: String(payload.subject) }) },
    })
    expect(breached?.severity).toBe('critical')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.subject).toContain('CRITICAL')
  })
})
