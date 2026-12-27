import { describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../..')

describe('icons and links of the docs site (#118)', () => {
  it('takes its icons, logo and preview image from the site, which has them, and links to its own repository', async () => {
    const script = `const { default: docs } = await import('./config/docs.ts'); console.log('RESULT' + JSON.stringify({ head: docs.head, meta: docs.markdown.meta, ...docs.markdown.themeConfig }))`
    const child = Bun.spawn(['bun', '-e', script], { cwd: ROOT, env: { ...process.env, APP_URL: 'mapshq.org' }, stdout: 'pipe', stderr: 'ignore' })
    const { head, logo, meta, socialLinks } = JSON.parse((await new Response(child.stdout).text()).split('RESULT')[1]!) as {
      head: Array<[string, Record<string, string>]>
      logo: string
      meta: Record<string, string>
      socialLinks: Array<{ link: string }>
    }
    const icons = head.flatMap(([tag, { rel = '', href = '' }]) => tag === 'link' && rel.includes('icon') ? [href] : [])
    expect(icons).toHaveLength(3)
    // BunPress puts `/docs` in front of a path, and nothing serves these there.
    for (const file of [...icons, logo, meta['og:image']!]) {
      expect(file).toStartWith('https://mapshq.org/')
      expect(existsSync(join(ROOT, 'public', new URL(file).pathname)), file).toBe(true)
    }
    expect(socialLinks.map(({ link }) => link)).toEqual(['https://github.com/hqorgs/mapshq'])
  })
})
