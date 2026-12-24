import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import { MCP_TOOLS } from '../../packages/mcp/src/server'

const FRAMEWORK_GUIDES: Array<{ guide: string, exampleDir: string, browser: boolean }> = [
  { guide: 'docs/guides/react.md', exampleDir: 'examples/react', browser: true },
  { guide: 'docs/guides/vue.md', exampleDir: 'examples/vue', browser: true },
  { guide: 'docs/guides/svelte.md', exampleDir: 'examples/svelte', browser: true },
  { guide: 'docs/guides/solid.md', exampleDir: 'examples/solid', browser: true },
  { guide: 'docs/guides/nuxt.md', exampleDir: 'examples/nuxt', browser: true },
  { guide: 'docs/guides/stx.md', exampleDir: 'examples/stx', browser: true },
  { guide: 'docs/guides/react-native.md', exampleDir: 'examples/react-native', browser: true },
  { guide: 'docs/guides/html.md', exampleDir: 'examples/html-form', browser: true },
  { guide: 'docs/guides/server.md', exampleDir: 'examples/bun-server', browser: false },
  { guide: 'docs/guides/stacks.md', exampleDir: 'examples/bun-server', browser: false },
]

describe('framework integration & migration guides (#120)', () => {
  it('ships every framework guide with a matching runnable example and sidebar link', () => {
    const docsConfig = readFileSync('config/docs.ts', 'utf8')
    for (const entry of FRAMEWORK_GUIDES) {
      expect(existsSync(entry.guide)).toBe(true)
      expect(existsSync(entry.exampleDir)).toBe(true)

      const content = readFileSync(entry.guide, 'utf8')
      const linkPath = `/${entry.guide.replace(/^docs\//, '').replace(/\.md$/, '')}`
      expect(docsConfig).toContain(`link: '${linkPath}'`)

      if (entry.browser) {
        expect(content).toContain('mapshq_pk_')
        expect(content).not.toContain('mapshq_sk_live')
      }
    }
  })

  it('ships both Mapbox and Google migration guides wired into docs navigation', () => {
    const docsConfig = readFileSync('config/docs.ts', 'utf8')
    for (const file of ['docs/migration/from-mapbox.md', 'docs/migration/from-google.md']) {
      expect(existsSync(file)).toBe(true)
      const linkPath = `/${file.replace(/^docs\//, '').replace(/\.md$/, '')}`
      expect(docsConfig).toContain(`link: '${linkPath}'`)
    }
  })

  it('lists every tool the MCP server has, and no other', async () => {
    const guide = await Bun.file('docs/guides/mcp.md').text()
    const listed = [...guide.matchAll(/^\| `([a-z_]+)` \|/gm)].map(m => m[1]!)
    expect(listed.sort()).toEqual(MCP_TOOLS.map(tool => tool.name).sort())
  })
})
