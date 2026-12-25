import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectCapacitySnapshot, componentMemory, directorySizeBytes, evaluateCapacityTriggers, formatCapacityMarkdown, hostMemory, storeSizeBytes } from '../../app/Support/capacity'
import { capacityReviewMail } from '../../app/Support/capacityReview'

let root: string

describe('capacity report (#98)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-capacity-'))
    mkdirSync(join(root, 'artifacts', 'r1'), { recursive: true })
    mkdirSync(join(root, 'store'), { recursive: true })
    writeFileSync(join(root, 'artifacts', 'r1', 'streets.jsonl'), 'x'.repeat(2048))
    writeFileSync(join(root, 'store', 'addr-us.sqlite'), 'y'.repeat(4096))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('measures recursive directory sizes accurately', () => {
    expect(directorySizeBytes(join(root, 'artifacts'))).toBe(2048)
    expect(directorySizeBytes(join(root, 'store'))).toBe(4096)
    expect(directorySizeBytes(join(root, 'nonexistent'))).toBe(0)
  })

  it('counts the address files of a release as Tier 2, and nothing else in its directory', () => {
    const release = join(root, 'release')
    mkdirSync(release)
    writeFileSync(join(release, 'addr-us.sqlite'), 'a'.repeat(300))
    writeFileSync(join(release, 'addr-fr.sqlite'), 'a'.repeat(200))
    writeFileSync(join(release, 'prefix-r1.sqlite'), 'p'.repeat(9000))
    writeFileSync(join(release, 'streets-eu-west.jsonl.zst'), 's'.repeat(700))
    expect(storeSizeBytes(release)).toBe(500)
    expect(storeSizeBytes(join(release, 'addr-us.sqlite'))).toBe(300)
    expect(storeSizeBytes(join(root, 'nonexistent'))).toBe(0)
  })

  const calm = {
    totalMemoryBytes: 16e9,
    availableMemoryBytes: 6e9,
    typesenseActiveBytes: 2.5e9,
    volumes: [{ resource: '/', percent: 40, threshold: 80, detail: '' }, { resource: '/data', percent: 55, threshold: 80, detail: '' }],
    suggest: { count: 5000, p95Ms: 35, p95Over: false, budgetMs: 60 },
  }
  const levels = (input: typeof calm | Record<string, unknown>) => Object.fromEntries(evaluateCapacityTriggers({ ...calm, ...input }).map(t => [t.id, t.level]))

  it('reaches each trigger at its own threshold, and names what to do', () => {
    expect(levels({})).toEqual({ 'memory-headroom': 'ok', 'typesense-memory': 'ok', 'data-disk': 'ok', 'suggest-p95': 'ok' })
    expect(levels({ availableMemoryBytes: 2.3e9 })['memory-headroom']).toBe('action')
    expect(levels({ availableMemoryBytes: 2.5e9 })['memory-headroom']).toBe('ok')
    expect(levels({ typesenseActiveBytes: 3.5e9 })['typesense-memory']).toBe('warn')
    expect(levels({ typesenseActiveBytes: 12.5e9 })['typesense-memory']).toBe('action')
    expect(levels({ volumes: [calm.volumes[0], { ...calm.volumes[1], percent: 70 }] })['data-disk']).toBe('action')
    expect(levels({ suggest: { ...calm.suggest, p95Ms: 60 } })['suggest-p95']).toBe('action')
    expect(evaluateCapacityTriggers(calm).every(t => t.next.length > 20)).toBe(true)
  })

  it('says unknown, not fine, when a source could not be read or says too little', () => {
    expect(levels({ typesenseActiveBytes: null, volumes: [], suggest: null })).toEqual({ 'memory-headroom': 'ok', 'typesense-memory': 'unknown', 'data-disk': 'unknown', 'suggest-p95': 'unknown' })
    expect(levels({ suggest: { ...calm.suggest, count: 12, p95Ms: 400 } })['suggest-p95']).toBe('unknown')
  })

  it('sums memory by component, and counts only this app\'s Bun processes as MapsHQ', () => {
    const cwd: Record<number, string> = { 20: '/var/www/mapshq/releases/abc', 21: '/var/www/loghq/releases/def', 22: '/var/www/mapshq-old' }
    const memory = componentMemory([
      '   10 2000000 /opt/typesense/typesense-server --data-dir=/data',
      '   11   50000 postgres: checkpointer',
      '   12   70000 /usr/lib/postgresql/17/bin/postgres -D /data/pg',
      '   13    9000 /usr/bin/redis-server 127.0.0.1:6379',
      '   20  300000 bun run api.ts',
      '   21  400000 /usr/local/bin/bun serve',
      '   22  100000 bun serve',
      '   30   10000 /usr/bin/bash -c typesense-server',
      '',
    ].join('\n'), { root: '/var/www/mapshq', cwd: pid => cwd[pid] ?? null })
    expect(memory).toEqual([
      { component: 'typesense', processes: 1, residentBytes: 2000000 * 1024 },
      { component: 'other bun', processes: 2, residentBytes: 500000 * 1024 },
      { component: 'mapshq', processes: 1, residentBytes: 300000 * 1024 },
      { component: 'postgres', processes: 2, residentBytes: 120000 * 1024 },
      { component: 'redis', processes: 1, residentBytes: 9000 * 1024 },
    ])
  })

  it('reads available memory and page cache as the kernel counts them', () => {
    expect(hostMemory('MemTotal:       16000000 kB\nMemFree:  100000 kB\nMemAvailable:    6000000 kB\nCached:   5000000 kB\nSwapCached: 1 kB\n'))
      .toEqual({ total: 16000000 * 1024, available: 6000000 * 1024, pageCache: 5000000 * 1024 })
    expect(hostMemory(null)).toMatchObject({ pageCache: null })
    expect(hostMemory(null).total).toBeGreaterThan(0)
  })

  it('collects a snapshot of this machine and renders it', async () => {
    const snap = await collectCapacitySnapshot({
      artifactsPath: join(root, 'artifacts'),
      storePath: join(root, 'store'),
      typesenseUrl: 'http://127.0.0.1:8108',
      typesenseApiKey: 'test-key',
      suggest: async () => { throw new Error('no database') },
      fetch: (async () => Response.json({ typesense_memory_active_bytes: '1500000000' })) as unknown as typeof fetch,
    })
    expect(snap.typesense).toEqual({ reachable: true, activeMemoryBytes: 1_500_000_000 })
    expect(snap.storage.releases).toEqual([{ release: 'r1', bytes: 2048 }])
    // This very process, wherever it runs.
    expect(snap.components.some(c => c.component === 'mapshq' && c.residentBytes > 0)).toBe(true)
    expect(snap.suggest).toBeNull()

    const md = formatCapacityMarkdown(snap)
    expect(md).toContain('| Typesense index (active) | 1.50 GB |')
    expect(md).toContain('| Release r1 |')
    expect(md).toContain('**[UNKNOWN]** `suggest-p95`')
  })

  it('is reviewed every quarter, with the reading, what was reached and what could not be read', async () => {
    const scheduler = await Bun.file(join(import.meta.dir, '../../app/Scheduler.ts')).text()
    expect(scheduler).toContain('schedule.job(\'RemindCapacityReviewJob\').cron(\'15 9 1 1,4,7,10 *\')')

    const snapshot = await collectCapacitySnapshot({ artifactsPath: join(root, 'artifacts'), storePath: join(root, 'store') })
    const trigger = (id: string, level: string) => ({ id, level, detail: 'read', next: 'twice the memory' })
    const quiet = capacityReviewMail({ ...snapshot, triggers: [trigger('data-disk', 'ok')] } as never)
    expect(quiet.subject).toBe('MapsHQ capacity review: no scaling trigger reached')
    expect(quiet.body).not.toContain('could not be read')

    const mail = capacityReviewMail({ ...snapshot, triggers: [trigger('memory-headroom', 'action'), trigger('suggest-p95', 'unknown')] } as never)
    expect(mail.subject).toBe('MapsHQ capacity review: 1 scaling trigger reached')
    expect(mail.body).toContain('could not be read: suggest-p95')
    expect(mail.body).toContain('from the AWS bill by tag')
    expect(mail.body).toContain(formatCapacityMarkdown({ ...snapshot, triggers: [trigger('memory-headroom', 'action'), trigger('suggest-p95', 'unknown')] } as never))
    expect(mail.data).toEqual({ reached: ['memory-headroom'], unknown: ['suggest-p95'] })
  })
})
