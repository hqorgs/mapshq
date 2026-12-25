import { afterAll, describe, expect, mock, test } from 'bun:test'
import { defineValidator } from '@stacksjs/validation'
import { validateActionPayload } from '@stacksjs/router/action-validation'
import { validRelease } from '../../app/Data/releaseControl'
import { checkInput } from '../../app/Support/actionInput'

// Through the router's own resolver, so these prove app/Validators is found by
// name, not only that the functions inside it work.
async function check(validations: Record<string, unknown>, data: Record<string, unknown>) {
  return validateActionPayload(data, validations as never)
}

const RELEASES: unknown[] = ['2026-12-25.1', ' r1 ', 'a_b-c.d', '', '   ', 'has space', 'a/b', '../x', 'x'.repeat(101), null, undefined, 7]

describe('ReleaseId', () => {
  test('trims a release id', async () => {
    const result = await check({ release: 'ReleaseId' }, { release: ' 2026-12-25.1 ' })
    expect(result.valid).toBe(true)
    expect(result.validated.release).toBe('2026-12-25.1')
  })

  test('refuses what a release directory would not accept, and an omitted id', async () => {
    for (const data of [{ release: 'a/b' }, { release: '' }, { release: 7 }, {}])
      expect((await check({ release: 'ReleaseId' }, data)).errors.release).toEqual(['release is a release id'])
  })

  test('agrees with validRelease on every input', async () => {
    for (const release of RELEASES)
      expect(`${String(release)} ${(await check({ release: 'ReleaseId' }, { release })).valid}`).toBe(`${String(release)} ${validRelease(release) !== null}`)
  })
})

describe('ThemeSlug', () => {
  test('trims and lowercases', async () => {
    const result = await check({ slug: 'ThemeSlug' }, { slug: '  Midnight-Blue ' })
    expect(result.valid).toBe(true)
    expect(result.validated.slug).toBe('midnight-blue')
  })

  test('refuses a blank or omitted slug as not found', async () => {
    for (const data of [{ slug: '' }, { slug: '   ' }, {}])
      expect((await check({ slug: 'ThemeSlug' }, data)).errors.slug).toEqual(['Theme not found'])
  })
})

describe('checkInput', () => {
  test('a validator that throws propagates, so the route answers 500', async () => {
    const broken = defineValidator({ name: 'Broken', validate: () => { throw new Error('database unavailable') } })
    await expect(checkInput({ x: 'y' }, { x: { validator: broken } } as never)).rejects.toThrow('database unavailable')
  })
})

// The actions: the internal release routes after their secret check, the
// theme routes after sign-in. Stand in for both, and for what each does with
// a good id, so only the input check is exercised.
const reached: string[] = []
const realRelease = await import('../../app/Data/releaseControl')
const realAuth = await import('@stacksjs/auth/middleware')
const realCatalog = await import('../../app/Themes/catalog')
mock.module('../../app/Data/releaseControl', () => ({
  ...realRelease,
  refuseWithoutSecret: () => null,
  queuePrepare: async (r: string) => { reached.push(r); return { release: r } },
  rollBackTo: async (r: string) => { reached.push(r); return { release: r } },
  switchToPrepared: async (r: string) => { reached.push(r); return { release: r } },
  prepareState: async (r: string) => { reached.push(r); return { release: r } },
}))
mock.module('@stacksjs/auth/middleware', () => ({ ...realAuth, authenticatedUser: async () => ({ id: 1 }), optionalRequestUser: async () => null }))
mock.module('../../app/Themes/catalog', () => ({ ...realCatalog, findGalleryTheme: async (slug: string) => { reached.push(slug); return null } }))
afterAll(() => {
  mock.module('../../app/Data/releaseControl', () => realRelease)
  mock.module('@stacksjs/auth/middleware', () => realAuth)
  mock.module('../../app/Themes/catalog', () => realCatalog)
})

describe('the internal release routes', () => {
  for (const name of ['PrepareReleaseAction', 'RollbackReleaseAction', 'SwitchReleaseAction', 'ReleasePrepareStatusAction']) {
    test(`${name} refuses a bad release with 422 and passes a good one on trimmed`, async () => {
      const { default: action } = await import(`../../app/Actions/Internal/${name}`)
      const run = (release: unknown) => action.handle({ get: (k: string) => k === 'release' ? release : undefined } as never) as Promise<Response>
      for (const release of [undefined, '', 'a/b', 'has space']) {
        const res = await run(release)
        expect(res.status).toBe(422)
        expect(await res.json()).toEqual({ error: 'release is a release id' })
      }
      reached.length = 0
      const ok = await run(' r1 ')
      expect(ok.status).not.toBe(422)
      expect(reached).toEqual(['r1'])
    })
  }
})

describe('the theme routes', () => {
  for (const name of ['ShowThemeAction', 'UpdateThemeAction', 'VoteThemeAction']) {
    test(`${name} answers a blank slug 404 Theme not found`, async () => {
      const { default: action } = await import(`../../app/Actions/Themes/${name}`)
      for (const slug of [undefined, '', '  ']) {
        const res = await action.handle({ params: { slug }, get: () => undefined, jsonBody: {} } as never) as Response
        expect(res.status).toBe(404)
        expect(await res.text()).toContain('Theme not found')
      }
    })
  }

  test('ShowThemeAction looks a slug up lowercased and trimmed', async () => {
    const { default: action } = await import('../../app/Actions/Themes/ShowThemeAction')
    reached.length = 0
    const res = await action.handle({ params: { slug: ' Midnight ' }, get: () => undefined } as never) as Response
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('Theme \\"midnight\\" not found')
    expect(reached).toEqual(['midnight'])
  })
})
