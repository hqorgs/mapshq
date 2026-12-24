import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..', '..')
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')

/** The example each guide in `docs/guides/` shows. */
const SHOWN: Record<string, string> = {
  'html': 'examples/html-form/index.html',
  'nuxt': 'examples/nuxt/app/composables/useMapsHQAddress.ts',
  'react': 'examples/react/AddressAutocomplete.tsx',
  'react-native': 'examples/react-native/AddressInput.tsx',
  'server': 'examples/bun-server/index.ts',
  'solid': 'examples/solid/AddressAutocomplete.tsx',
  'stx': 'examples/stx/pages/address-form.stx',
  'svelte': 'examples/svelte/AddressAutocomplete.svelte',
  'vue': 'examples/vue/AddressAutocomplete.vue',
}

/** `bun run build:examples` builds the examples, so a guide that carries one word for word is checked too. */
describe('framework guides (#120) and examples (#194)', () => {
  it.each(Object.entries(SHOWN))('docs/guides/%s.md shows %s as it is', (guide, example) => {
    expect(read(`docs/guides/${guide}.md`)).toContain(`\n${read(example).trimEnd()}\n\`\`\``)
  })

  it('the HTML guide names only attributes the drop-in reads', () => {
    const source = read('packages/dropin/src/index.ts')
    const attributes = new Set(Array.from(read('docs/guides/html.md').matchAll(/\bdata-[a-z0-9-]+/g), ([name]) => name))
    expect(attributes.size).toBeGreaterThan(10)
    for (const name of attributes) {
      const key = name.slice('data-'.length).replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())
      expect([name, source.includes(name) || new RegExp(`(?:\\bd|dataset\\??)\\.${key}\\b`).test(source)]).toEqual([name, true])
    }
  })
})
