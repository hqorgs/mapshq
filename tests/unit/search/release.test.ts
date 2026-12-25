import type { StreetImportDocument } from '../../../app/Data/StreetDocument'
import type { StreetDocument } from '../../../app/Search/StreetIndex'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { describeFile } from '../../../app/Data/Manifest'
import { loadRelease, readPointer, readReleaseInfo, readStreetDocuments, ReleaseError, releaseDir, streamStreetDocuments, writePointer, writeReleaseInfo } from '../../../app/Search/release'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { needsZstdDecoder } from '../../../app/Support/zstd'
import { sampleDocuments } from '../../fixtures/sample'

const root = mkdtempSync(join(tmpdir(), 'mapshq-release-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** The import line (#34) a search document came from. */
function importLine(d: StreetDocument): StreetImportDocument {
  const { lat, lng } = d.location
  return {
    id: d.id,
    name: d.name,
    name_alt: d.name_alt ?? [],
    locality: d.locality,
    region: d.region ?? [],
    postcodes: d.postcodes ?? [],
    country: d.country,
    location: [lat, lng],
    bbox: d.bbox ?? [lng, lat, lng, lat],
    importance: d.importance,
    n_addr: d.addresses ?? 0,
    d_street: d.display?.street ?? d.name,
    d_locality: d.display?.locality ?? '',
    d_region: d.display?.region ?? '',
    d_postcode: d.display?.postcode ?? '',
    source: d.source ?? 'sample',
  }
}

function writeRelease(name: string, lines: unknown[], compressed = true): string {
  const dir = join(root, name)
  const text = `${lines.map(l => JSON.stringify(l)).join('\n')}\n`
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, compressed ? 'streets-sample.jsonl.zst' : 'streets-sample.jsonl'), compressed ? Bun.zstdCompressSync(text) : text)
  return dir
}

describe('releases (#15)', () => {
  it('writes and reads the release pointer', () => {
    const path = join(root, 'pointer', 'current.json')
    expect(readPointer(path)).toBeNull()
    writePointer('sample', '/srv/releases/sample', path)
    expect(readPointer(path)).toMatchObject({ release: 'sample', dir: '/srv/releases/sample' })
  })

  it('loads a release with a 0-byte file for a country without postcodes', async () => {
    const lines = sampleDocuments().map(importLine)
    const dir = writeRelease('empty-postcodes', lines)
    const empty = join(dir, 'postcodes-ee.jsonl.zst')
    writeFileSync(empty, '')
    expect(needsZstdDecoder(empty)).toBe(false)
    expect(needsZstdDecoder(join(dir, 'streets-sample.jsonl.zst'))).toBe(true)
    expect([...readStreetDocuments(dir)].length).toBe(lines.length)
    let streamed = 0
    for await (const _doc of streamStreetDocuments(dir)) streamed++
    expect(streamed).toBe(lines.length)
    expect(await describeFile(dir, 'postcodes-ee.jsonl.zst')).toMatchObject({ kind: 'postcodes', shard: 'ee', bytes: 0, rows: 0 })
  })

  it('reads compressed and plain documents, and names the file and line of a bad one', async () => {
    const lines = sampleDocuments().map(importLine)
    const zstDir = writeRelease('zst', lines)
    const plainDir = writeRelease('plain', lines, false)
    expect([...readStreetDocuments(zstDir)].length).toBe(lines.length)
    expect([...readStreetDocuments(plainDir)].length).toBe(lines.length)
    const streamed: StreetDocument[] = []
    for await (const doc of streamStreetDocuments(zstDir)) streamed.push(doc)
    expect(streamed.length).toBe(lines.length)
    const bad = writeRelease('bad', [lines[0], { ...lines[1], country: 'fr' }])
    expect(() => [...readStreetDocuments(bad)]).toThrow(/streets-sample\.jsonl\.zst:2: country/)
    const collectBad = async () => {
      for await (const _ of streamStreetDocuments(bad)) { /* drain */ }
    }
    await expect(collectBad()).rejects.toThrow(/streets-sample\.jsonl\.zst:2: country/)
  })

  it('loads a release into the memory engine, where suggest finds it', async () => {
    const dir = writeRelease('live', sampleDocuments().map(importLine))
    const index = new MemoryStreetIndex()
    expect(await loadRelease(index, 'live', dir)).toEqual({ documents: sampleDocuments().length })
    const { body } = await suggest({ q: 'hauptstr 12 ber', params: { limit: 5 } }, { index, store: null, attribution: () => '' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 })
    expect(body.results[0]!.text).toContain('Hauptstraße')
  })

  it('drops a release whose import failed, so loading it again works once the files are fixed', async () => {
    const lines = sampleDocuments().map(importLine)
    const dir = writeRelease('retry', [lines[0], { ...lines[1], country: 'fr' }])
    const index = new MemoryStreetIndex()
    await expect(loadRelease(index, 'retry', dir)).rejects.toThrow(/country/)
    expect((await index.stats()).releases).not.toContain('retry')
    writeRelease('retry', lines)
    expect(await loadRelease(index, 'retry', dir)).toEqual({ documents: lines.length })
    expect((await index.stats()).activeRelease).toBe('retry')
  })

  it('writes and reads release.json, the sources and dates credit lines need', () => {
    const dir = join(root, 'info')
    mkdirSync(dir, { recursive: true })
    expect(readReleaseInfo(dir)).toBeNull()
    writeReleaseInfo(dir, { release: 'r1', builtAt: '2026-12-03T00:00:00Z', sources: { 'overture-fr': { version: '2026-11-18.0', updated: '2026-11-02' } } })
    expect(readReleaseInfo(dir)!.sources['overture-fr']).toEqual({ version: '2026-11-18.0', updated: '2026-11-02' })
  })

  it('refuses a release id that is not a plain name', () => {
    expect(() => releaseDir('../etc')).toThrow(ReleaseError)
    expect(releaseDir('2026-12-01.0', '/srv')).toBe('/srv/2026-12-01.0')
  })
})
