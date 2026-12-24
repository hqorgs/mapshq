import type { SiteMemoryReading } from '../../../app/Support/siteMemory'
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryAlertState } from '../../../app/Ops/alertState'
import { checkSiteMemory, evaluateSiteMemory, readSiteMemory } from '../../../app/Support/siteMemory'

const MiB = 1024 * 1024

// mapshq-main on 24 December 2026: half of what it needs is in swap.
const SHORT: SiteMemoryReading = { site: 'main', anonBytes: 250974208, fileBytes: 0, limitBytes: 268435456, stalledPercent: 1.17, highEvents: 4423, swapBytes: 243830784 }
const ROOMY: SiteMemoryReading = { ...SHORT, limitBytes: 768 * MiB, anonBytes: 472 * MiB, swapBytes: 0, stalledPercent: 0 }

describe('the memory the website and the API need (#96)', () => {
  let dir = ''
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  it('counts what was swapped out, so a process held at its limit does not look healthy', () => {
    expect(evaluateSiteMemory(SHORT)).toMatchObject({ severity: 'critical', neededMiB: 472, swappedMiB: 233, limitMiB: 256, percentNeeded: 184 })
    expect(evaluateSiteMemory(ROOMY)).toMatchObject({ severity: 'ok', percentNeeded: 61, reasons: [] })
  })

  it('warns close to the limit, and on stalls alone', () => {
    expect(evaluateSiteMemory({ ...ROOMY, anonBytes: 660 * MiB }).severity).toBe('warning')
    expect(evaluateSiteMemory({ ...ROOMY, stalledPercent: 6 }).severity).toBe('warning')
    expect(evaluateSiteMemory({ ...ROOMY, stalledPercent: 25 }).severity).toBe('critical')
    expect(evaluateSiteMemory({ ...ROOMY, limitBytes: null }).severity).toBe('ok')
  })

  it('reads every running release from the slices systemd makes, and nothing elsewhere', () => {
    dir = mkdtempSync(join(tmpdir(), 'site-memory-'))
    expect(readSiteMemory(dir)).toEqual([])
    for (const release of ['aaaaaaa', 'bbbbbbb']) {
      const unit = join(dir, 'system-mapshq\\x2dmain.slice', `mapshq-main@${release}.service`)
      mkdirSync(unit, { recursive: true })
      writeFileSync(join(unit, 'memory.stat'), 'anon 250974208\nfile 0\n')
      writeFileSync(join(unit, 'memory.high'), '268435456\n')
      writeFileSync(join(unit, 'memory.swap.current'), '243830784\n')
      writeFileSync(join(unit, 'memory.pressure'), 'some avg10=3.62 avg60=2.77 avg300=1.17 total=7986905\n')
      writeFileSync(join(unit, 'memory.events'), 'low 0\nhigh 4423\n')
    }
    expect(readSiteMemory(dir)).toEqual([SHORT, SHORT])
  })

  it('alerts once per change and per site, the all-clear included, on the worst release', async () => {
    const raised: string[] = []
    const state = memoryAlertState<Record<string, 'ok' | 'warning' | 'critical'>>()
    const run = (...readings: SiteMemoryReading[]) => checkSiteMemory({ readings, state, raise: async alert => raised.push(`${alert.state} ${alert.title}`) })
    const api: SiteMemoryReading = { ...ROOMY, site: 'api' }
    await run(ROOMY, api)
    await run(ROOMY, SHORT, api)
    await run(SHORT, api)
    await run(ROOMY, api)
    expect(raised).toEqual([
      'alarm mapshq-main memory critical: needs 472 MiB, 184% of its 256 MiB memoryHigh',
      'ok mapshq-main memory back to normal (was critical)',
    ])
  })

  it('does nothing where neither runs under ts-cloud', async () => {
    expect(await checkSiteMemory({ readings: [], raise: async () => { throw new Error('raised') } })).toEqual([])
  })
})
