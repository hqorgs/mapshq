import { describe, expect, it } from 'bun:test'
import { typesenseMemoryAlertPayload } from '../../../app/Notifications/TypesenseMemoryAlert'
import { memoryAlertState } from '../../../app/Ops/alertState'
import { checkTypesenseMemory, evaluateTypesenseMemory, parseTypesenseCgroup } from '../../../app/Support/typesenseMemory'

const MB = 1024 * 1024

// The HQ host's ts-cloud-typesense cgroup on 2026-12-14 at 04:53Z, two
// releases loaded after an import: at memory.high, but barely stalled.
const HQ_TWO_RELEASES = {
  stat: 'anon 5408473088\nfile 1336832000\nkernel 87199744\nfile_dirty 0\ninactive_file 1333329920\n',
  high: '7864320000\n',
  max: '8912896000\n',
  pressure: 'some avg10=0.00 avg60=0.00 avg300=0.00 total=558168\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=558106\n',
  events: 'low 0\nhigh 12248\nmax 0\noom 0\noom_kill 0\n',
}

describe('Typesense memory as systemd enforces it (#96)', () => {
  it('reads index memory, the limit, stalls and high events from the cgroup', () => {
    const reading = parseTypesenseCgroup(HQ_TWO_RELEASES)
    expect(reading).toEqual({ anonBytes: 5408473088, fileBytes: 1336832000, limitBytes: 7864320000, stalledPercent: 0, highEvents: 12248 })
  })

  it('falls back to memory.max when no high mark is set, and to no limit when neither is', () => {
    expect(parseTypesenseCgroup({ ...HQ_TWO_RELEASES, high: 'max\n' }).limitBytes).toBe(8912896000)
    expect(parseTypesenseCgroup({ ...HQ_TWO_RELEASES, high: 'max\n', max: 'max\n' }).limitBytes).toBeNull()
  })

  it('is healthy at memory.high when the page cache, not the index, fills it', () => {
    const evaluation = evaluateTypesenseMemory(parseTypesenseCgroup(HQ_TWO_RELEASES))
    expect(evaluation.severity).toBe('ok')
    expect(evaluation.percentUsed).toBe(68.8)
    expect(evaluation.highEvents).toBe(12248)
  })

  it('warns at 80% and is critical at 90% of memory.high in index memory', () => {
    const at = (anonMB: number) => evaluateTypesenseMemory({ anonBytes: anonMB * MB, fileBytes: 0, limitBytes: 7500 * MB, stalledPercent: 0, highEvents: 0 })
    expect(at(5900).severity).toBe('ok')
    expect(at(6000).severity).toBe('warning')
    expect(at(6750).severity).toBe('critical')
    // A third release loaded beside two would be about 8.1 GB.
    expect(at(8100).reasons[0]).toContain('index memory 8100 MiB is 108% of memoryHigh 7500 MiB')
  })

  it('alerts on time stalled on memory even with the index under its limit', () => {
    const stalled = (avg300: string) => evaluateTypesenseMemory(parseTypesenseCgroup({ ...HQ_TWO_RELEASES, pressure: `some avg10=40.00 avg60=30.00 avg300=${avg300} total=99\n` }))
    expect(stalled('4.99').severity).toBe('ok')
    expect(stalled('5.00').severity).toBe('warning')
    expect(stalled('21.50').severity).toBe('critical')
    expect(stalled('21.50').reasons).toEqual(['stalled on memory 21.5% of the last five minutes'])
  })

  it('takes a lowered limit, to drill the alert', () => {
    expect(evaluateTypesenseMemory(parseTypesenseCgroup(HQ_TWO_RELEASES), { limitBytes: 1 * MB }).severity).toBe('critical')
  })

  it('alerts once per change of severity, including the all-clear', async () => {
    const raised: Array<{ state: string, title: string }> = []
    const state = memoryAlertState<{ severity: 'ok' | 'warning' | 'critical' }>()
    const run = (avg300: string) => checkTypesenseMemory({
      reading: parseTypesenseCgroup({ ...HQ_TWO_RELEASES, pressure: `some avg10=0 avg60=0 avg300=${avg300} total=1\n` }),
      state,
      raise: async (alert) => { raised.push({ state: alert.state, title: alert.title }) },
    })
    await run('0')
    await run('30')
    await run('30')
    await run('0')
    expect(raised).toEqual([
      { state: 'alarm', title: 'Typesense memory critical: stalled on memory 30% of the last five minutes' },
      { state: 'ok', title: 'Typesense memory back to normal (was critical)' },
    ])
    expect(state.current()).toEqual({ severity: 'ok' })
  })

  it('does nothing where Typesense does not run under ts-cloud', async () => {
    expect(await checkTypesenseMemory({ reading: null, raise: async () => { throw new Error('raised') } })).toBeNull()
  })

  it('formats the alert with what it measured and the runbook', () => {
    const evaluation = evaluateTypesenseMemory(parseTypesenseCgroup(HQ_TWO_RELEASES), { limitBytes: 1 * MB })
    const payload = typesenseMemoryAlertPayload(evaluation)
    expect(payload.subject).toStartWith('[MapsHQ CRITICAL] Typesense memory: index memory 5158 MiB')
    expect(payload.body).toContain('Page cache: 1275 MiB (reclaimable, not counted)')
    expect(payload.body).toContain('memory.high reached 12248 times')
    expect(payload.body).toContain('docs/runbooks/alerts.md#typesense-memory')
    expect(payload.data?.kind).toBe('typesense_memory_alert')
  })
})
