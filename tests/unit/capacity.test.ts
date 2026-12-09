import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectCapacitySnapshot, directorySizeBytes, evaluateCapacityTriggers, formatCapacityMarkdown } from '../../app/Support/capacity'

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

  it('evaluates Typesense RAM and disk scaling triggers', () => {
    const ok = evaluateCapacityTriggers({
      totalMemoryBytes: 16_000_000_000,
      typesenseActiveBytes: 2_500_000_000,
      artifactsBytes: 5_000_000_000,
      storeBytes: 2_800_000_000,
    })
    expect(ok.every(t => t.level === 'ok')).toBe(true)

    const action = evaluateCapacityTriggers({
      totalMemoryBytes: 16_000_000_000,
      typesenseActiveBytes: 12_500_000_000, // > 75% of 16 GB
      artifactsBytes: 85_000_000_000,
      storeBytes: 3_000_000_000,
    })
    expect(action.find(t => t.id === 'typesense-ram')?.level).toBe('action')
    expect(action.find(t => t.id === 'data-disk')?.level).toBe('warn')
  })

  it('collects a snapshot with mocked Typesense metrics and renders Markdown', async () => {
    const snap = await collectCapacitySnapshot({
      artifactsPath: join(root, 'artifacts'),
      storePath: join(root, 'store'),
      typesenseUrl: 'http://127.0.0.1:8108',
      typesenseApiKey: 'test-key',
      fetch: (async () => Response.json({ typesense_memory_active_bytes: '1500000000' })) as unknown as typeof fetch,
    })

    expect(snap.typesense.reachable).toBe(true)
    expect(snap.typesense.activeMemoryBytes).toBe(1_500_000_000)
    expect(snap.storage.artifactsBytes).toBe(2048)

    const md = formatCapacityMarkdown(snap)
    expect(md).toContain('# Capacity Snapshot')
    expect(md).toContain('1.50 GB')
    expect(md).toContain('typesense-ram')
  })
})
