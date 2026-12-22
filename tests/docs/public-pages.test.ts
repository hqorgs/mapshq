import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'
import docs from '../../config/docs'
import { publicDocsSidebar } from '../../app/Support/docsLlm'

const DOCS = resolve(import.meta.dir, '../../docs')
const globs = (docs.srcExclude ?? []).map(pattern => new Bun.Glob(pattern))
const excluded = (file: string): boolean => globs.some(glob => glob.match(file))
const pages = [...new Bun.Glob('**/*.md').scanSync(DOCS)].sort()

describe('what the docs site publishes (#118)', () => {
  it('leaves out decision records, runbooks and the other internal notes', () => {
    for (const dir of ['adr', 'benchmarks', 'data', 'operations', 'runbooks'])
      expect(pages.filter(p => p.startsWith(`${dir}/`) && !excluded(p))).toEqual([])
    // Every pattern names something that exists, so a renamed file cannot slip back in unnoticed.
    expect((docs.srcExclude ?? []).filter(pattern => !pages.some(p => new Bun.Glob(pattern).match(p)))).toEqual([])
  })

  it('publishes every page of the sidebar', () => {
    for (const { link } of publicDocsSidebar().flatMap(section => section.items)) {
      const slug = link.replace(/^\/|\/$/g, '') || 'index'
      const file = [`${slug}.md`, `${slug}/index.md`].find(f => existsSync(join(DOCS, f)))
      expect({ link, published: !!file && !excluded(file) }).toEqual({ link, published: true })
    }
  })

  it('never links from a published page to one that is left out', () => {
    const broken: string[] = []
    for (const page of pages.filter(p => !excluded(p))) {
      for (const [, target] of readFileSync(join(DOCS, page), 'utf8').matchAll(/\]\(([^)#\s]+)/g)) {
        if (/^(?:https?:|mailto:)/.test(target!)) continue
        const file = normalize(target!.startsWith('/') ? target!.slice(1) : join(dirname(page), target!)).replace(/(?:\.md)?$/, '.md')
        if (excluded(file)) broken.push(`${page} -> ${target}`)
      }
    }
    expect(broken).toEqual([])
  })
})
