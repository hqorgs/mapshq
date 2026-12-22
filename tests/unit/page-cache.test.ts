import { describe, expect, it } from 'bun:test'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import server from '../../config/server'
import { loadPublicV1OpenApi } from '../../app/Support/v1OpenApi'

const VIEWS = resolve(import.meta.dir, '../../resources/views')
const pages = [...new Bun.Glob('**/*.stx').scanSync(VIEWS)].filter(p => !/^(?:admin|dashboard|email|layouts|styleguide)\//.test(p))
const serverScript = (page: string): string => readFileSync(join(VIEWS, page), 'utf8').match(/<script server>[\s\S]*?<\/script>/)?.[0] ?? ''

describe('which rendered pages are kept (config/server.ts `cache`)', () => {
  it('keeps one render per address, never one per file', () => {
    expect(server.cache).toMatchObject({ renders: true, renderVary: 'url' })
  })

  it('never keeps a public page that reads something a deploy does not change', () => {
    // The words are the only thing a kept page may wait for; anything else it awaits is live.
    const live = pages.filter((page) => {
      const code = serverScript(page).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
      return /\bawait (?!translator\()/.test(code) || /\b(?:optionalRequestUser|useCookie|Date\.now|new Date\()/.test(code)
    })
    expect(live.length).toBeGreaterThan(5)
    expect(live.filter(page => !/definePageMeta\(\{[^)]*\bcache: false/.test(serverScript(page)))).toEqual([])
  })
})

describe('the API reference document (#119)', () => {
  it('names the error schema instead of writing it out on every response', () => {
    const doc = loadPublicV1OpenApi()
    const text = JSON.stringify(doc.paths)
    expect(text.match(/"\$ref":"#\/components\/schemas\/Problem"/g)!.length).toBeGreaterThan(300)
    expect(text).not.toContain('"secret_key_in_url"')
  })
})
