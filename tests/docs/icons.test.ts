import { describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../..')

describe('icons and links of the docs site (#118)', () => {
  it('takes its icons and logo from the site, which has them, and links to its own repository', async () => {
    const script = `const { default: docs } = await import('./config/docs.ts'); console.log('RESULT' + JSON.stringify(docs.markdown))`
    const child = Bun.spawn(['bun', '-e', script], { cwd: ROOT, env: { ...process.env, APP_URL: 'mapshq.org' }, stdout: 'pipe', stderr: 'ignore' })
    const markdown = JSON.parse((await new Response(child.stdout).text()).split('RESULT')[1]!) as {
      head: Array<[string, Record<string, string>]>
      themeConfig: { logo: string, socialLinks: Array<{ link: string }> }
    }
    const icons = markdown.head.flatMap(([tag, { rel = '', href = '' }]) => tag === 'link' && rel.includes('icon') ? [href] : [])
    expect(icons).toHaveLength(3)
    // BunPress puts `/docs` in front of a path, and nothing serves these there.
    for (const file of [...icons, markdown.themeConfig.logo]) {
      expect(file).toStartWith('https://mapshq.org/')
      expect(existsSync(join(ROOT, 'public', new URL(file).pathname)), file).toBe(true)
    }
    expect(markdown.themeConfig.socialLinks.map(({ link }) => link)).toEqual(['https://github.com/hqorgs/mapshq'])
  })
})
