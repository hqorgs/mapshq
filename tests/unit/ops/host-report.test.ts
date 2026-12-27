import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hostReport, parsePressure } from '../../../app/Support/hostReport'

describe('what the process and its host are short of (#393)', () => {
  let dir = ''
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  it('reads the kernel\'s figures for the sites, the engine and the host', () => {
    dir = mkdtempSync(join(tmpdir(), 'host-report-'))
    const unit = join(dir, 'system-mapshq\\x2dmain.slice', 'mapshq-main@aaaaaaa.service')
    const engine = join(dir, 'typesense')
    for (const at of [unit, engine]) {
      mkdirSync(at, { recursive: true })
      writeFileSync(join(at, 'memory.stat'), 'anon 838860800\nfile 0\n')
      writeFileSync(join(at, 'memory.high'), '805306368\n')
      writeFileSync(join(at, 'memory.pressure'), 'some avg10=60.00 avg60=50.00 avg300=40.00 total=1\n')
      writeFileSync(join(at, 'memory.events'), 'low 0\nhigh 12\n')
    }
    writeFileSync(join(unit, 'memory.swap.current'), '104857600\n')
    writeFileSync(join(dir, 'cpu'), 'some avg10=12.50 avg60=3.00 avg300=1.25 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n')
    const report = hostReport({ slice: dir, typesense: engine, pressure: dir })
    expect(report.sites).toEqual([{ site: 'main', neededMiB: 900, swappedMiB: 100, limitMiB: 768, stalledPercent: 40, highEvents: 12 }])
    expect(report.typesense).toEqual({ neededMiB: 800, limitMiB: 768, stalledPercent: 40 })
    expect(report.waiting).toEqual({ cpu: { now: 12.5, fiveMinutes: 1.25 }, io: null, memory: null })
    expect(report.rssMiB).toBeGreaterThan(0)
  })

  it('says nothing of a host that does not keep the figures', () => {
    const nowhere = join(tmpdir(), 'no-such-host')
    expect(hostReport({ slice: nowhere, typesense: nowhere, pressure: nowhere })).toMatchObject({ sites: [], typesense: null, waiting: { cpu: null, io: null, memory: null } })
    expect(parsePressure('')).toBeNull()
  })
})
