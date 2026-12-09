import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateDocsLlm, publicDocsSidebar } from '../../app/Support/docsLlm'

const outDir = mkdtempSync(join(tmpdir(), 'mapshq-docs-llms-'))
afterAll(() => rmSync(outDir, { recursive: true, force: true }))

describe('docs llms.txt & per-page plain markdown (#118)', () => {
  it('generates llms.txt, llms-full.txt, and expanded .md mirrors for every public sidebar page', () => {
    const sidebar = publicDocsSidebar()
    const expectedCount = sidebar.reduce((sum, s) => sum + s.items.length, 0)
    expect(expectedCount).toBeGreaterThan(20)

    const result = generateDocsLlm({ outDir, baseUrl: 'https://docs.mapshq.org' })
    expect(result.pages).toHaveLength(expectedCount)
    expect(existsSync(result.llmsTxtPath)).toBe(true)
    expect(existsSync(result.llmsFullTxtPath)).toBe(true)

    const llmsTxt = readFileSync(result.llmsTxtPath, 'utf8')
    expect(llmsTxt).toContain('# MapsHQ Documentation')
    expect(llmsTxt).toContain('https://docs.mapshq.org/llms-full.txt')
    expect(llmsTxt).toContain('https://docs.mapshq.org/quickstart.md')
    expect(llmsTxt).toContain('https://docs.mapshq.org/api/suggest.md')

    // Internal ADRs, runbooks, and operations docs must never leak into llms.txt.
    expect(llmsTxt).not.toContain('/adr/')
    expect(llmsTxt).not.toContain('/runbooks/')
    expect(llmsTxt).not.toContain('/operations/')

    // Quickstart snippet includes (`<<< @/examples/...`) must be expanded inline.
    const quickstartMd = readFileSync(join(outDir, 'quickstart.md'), 'utf8')
    expect(quickstartMd).not.toContain('<<< @/')
    expect(quickstartMd).toContain('curl -sG "https://api.mapshq.org/v1/suggest"')
    expect(quickstartMd).toContain('MAPSHQ_KEY')

    // No real live key in any generated markdown file.
    const full = readFileSync(result.llmsFullTxtPath, 'utf8')
    expect(full).not.toMatch(/mapshq_(?:sk|pk)_live_[A-Za-z0-9]{16,}/)
  })
})
