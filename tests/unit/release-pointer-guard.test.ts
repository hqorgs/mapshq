import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { assertPointerChangeAllowed } from '../../app/Support/environment'

describe('switching the release pointer without the canary', () => {
  it('is allowed on a developer\'s machine', () => {
    for (const env of ['local', 'development', 'dev'])
      expect(() => assertPointerChangeAllowed('maps:load', 'sample', env)).not.toThrow()
  })

  it('is refused anywhere else, naming maps:publish', () => {
    for (const env of ['production', 'staging', undefined, '']) {
      expect(() => assertPointerChangeAllowed('maps:sample --load', '2026-12-10-global', env))
        .toThrow('Take a release live with buddy maps:publish --release 2026-12-10-global.')
    }
  })

  it('is not done by any deploy hook', () => {
    const cloud = readFileSync(new URL('../../config/cloud.ts', import.meta.url), 'utf8')
    expect(cloud).not.toMatch(/maps:(sample|load)\b[^'\n]*--load|maps:load /)
  })
})
