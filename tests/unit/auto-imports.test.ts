import { describe, expect, it } from 'bun:test'
import { Glob } from 'bun'

/**
 * The committed auto-import lists name every export the framework makes
 * global. One name that no longer exists stops its whole list from loading,
 * and the framework only logs a warning. After renaming or removing an export
 * in `app/` or `resources/functions/`, run `./buddy generate:auto-imports`.
 */
const lists = new URL('../../storage/framework/auto-imports/', import.meta.url).pathname
const files = [...new Glob('*.ts').scanSync(lists)].filter(file => !file.endsWith('.d.ts')).sort()

describe('committed auto-imports', () => {
  for (const file of files) {
    it(`${file} names only exports that exist`, async () => {
      const source = await Bun.file(`${lists}${file}`).text()
      const missing: string[] = []
      for (const [, names, from] of source.matchAll(/^export \{([^}]+)\} from '(\.[^']+)'/gm)) {
        const loaded = await import(new URL(from!, `file://${lists}`).pathname) as Record<string, unknown>
        for (const name of names!.split(',').map(part => part.trim().split(/\s+as\s+/)[0]!.trim()).filter(Boolean)) {
          if (!(name in loaded))
            missing.push(`${name} from ${from}`)
        }
      }
      expect(missing).toEqual([])
    })
  }
})
