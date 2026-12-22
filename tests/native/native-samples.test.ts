import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, status, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { streetIndex } from '../../app/Search/engine'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../app/Search/runtime'
import { featureProject, testKey } from '../fixtures/keys'
import { activateSampleRelease } from '../fixtures/release'
import { sampleStore } from '../fixtures/sample'

const EXAMPLES = join(import.meta.dir, '..', '..', 'examples/native')
const API = 'https://api.mapshq.org'
const KEY = 'STX_PUBLIC_MAPSHQ_KEY'

/** The sample as `buddy dev:desktop --root` compiles it, with `key` in its `.env`. */
async function compileSample(sample: string, screen: string, key?: string): Promise<string> {
  const before = process.env[KEY]
  if (key === undefined)
    delete process.env[KEY]
  else
    process.env[KEY] = key
  try {
    const { code, diagnostics } = await compileNativeBundle({ screens: { [screen]: join(EXAMPLES, sample, `resources/native/${screen}.stx`) }, initialScreen: screen })
    expect(diagnostics.filter((d: { level?: string }) => d.level === 'error')).toEqual([])
    return code
  }
  finally {
    if (before === undefined)
      delete process.env[KEY]
    else
      process.env[KEY] = before
  }
}

/** A sample screen whose requests the app's own `/v1` routes answer. */
function mountSample(code: string, screen: string, options: { platform?: 'macos' | 'ios', craft?: Record<string, unknown>, secureStorage?: Record<string, string> } = {}) {
  return mountNativeScreen(code, screen, {
    platform: options.platform ?? 'macos',
    appURL: API,
    apiBase: API,
    secureStorage: options.secureStorage ?? {},
    // Like a real host: Craft's own `crypto`, and no global one.
    globals: { crypto: undefined },
    craft: { crypto: { randomUUID: async () => crypto.randomUUID() }, ...options.craft },
    api: async (path, init) => {
      const res = init.method === 'POST'
        ? await http.post(path, { body: String(init.body), headers: init.headers })
        : await http.get(path, { headers: init.headers })
      return status(res.status, await res.json())
    },
  })
}

describe('native sample apps (#138)', () => {
  let publishable = ''
  let formCode = ''
  let verifyCode = ''
  let restoreRelease: () => Promise<void> = async () => {}

  beforeAll(async () => {
    await refreshDatabase()
    restoreRelease = await activateSampleRelease(streetIndex() as MemoryStreetIndex, 'native-samples')
    setAddressStore(sampleStore())
    const { projectId } = await featureProject()
    publishable = (await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'sample', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['http://localhost'] } as never)).plaintext
    formCode = await compileSample('address-form', 'AddressForm', publishable)
    verifyCode = await compileSample('address-verify', 'AddressVerify')
  }, 60_000)
  beforeEach(() => resetThrottle())
  afterEach(unmountAllNativeScreens)
  afterAll(() => restoreRelease())

  it('commits no key, and ignores the builds that hold one', () => {
    const files = readdirSync(EXAMPLES, { recursive: true, withFileTypes: true }).filter(f => f.isFile() && !f.parentPath.includes('/storage'))
    expect(files.length).toBeGreaterThanOrEqual(8)
    for (const file of files.filter(f => f.name !== '.env'))
      expect(readFileSync(join(file.parentPath, file.name), 'utf8')).not.toMatch(/mapshq_(?:pk|sk)_[A-Za-z0-9]{12,}/)
    for (const path of ['address-form/.env', 'address-form/storage/framework/desktop', 'address-verify/storage/framework/desktop'])
      expect(Bun.spawnSync(['git', 'check-ignore', '-q', join(EXAMPLES, path)]).exitCode).toBe(0)
  })

  it('address-form says which setting is missing, and refuses to run on a secret key', async () => {
    for (const [key, said] of [[undefined, 'Missing STX_PUBLIC_MAPSHQ_KEY'], ['mapshq_sk_example', 'is a secret key']] as const) {
      const form = mountSample(await compileSample('address-form', 'AddressForm', key), 'AddressForm')
      await form.waitFor(() => form.byTestID('sample-error') !== undefined, 'the problem is shown')
      expect(form.texts().some(t => t.includes(said))).toBe(true)
      form.type(form.byTestID('sample-address-search')!, '1600 pennsy')
      await form.settle(200)
      expect(form.requests).toEqual([])
      form.unmount()
    }
  }, 30_000)

  it('address-form fills every field the chosen address has, on one session', async () => {
    const form = mountSample(formCode, 'AddressForm')
    await form.settle(20)
    expect(form.byTestID('sample-error')).toBeUndefined()
    const search = () => form.byTestID('sample-address-search')!
    form.type(search(), '1600 pennsy')
    await form.waitFor(() => (search().props.suggestions?.length ?? 0) > 0, 'suggestions shown')
    expect(search().props.suggestions[0]).toMatchObject({ title: '1600 Pennsylvania Avenue NW', subtitle: 'Washington, DC 20500' })

    form.press(search(), 'onSuggestionSelect', { id: search().props.suggestions[0].id })
    await form.waitFor(() => form.byTestID('field-street')?.props.value !== '', 'fields filled')
    const field = (name: string) => form.byTestID(`field-${name}`)!.props.value
    expect(['house-number', 'street', 'unit', 'city', 'region', 'postcode', 'country'].map(field))
      .toEqual(['1600', 'Pennsylvania Avenue NW', '', 'Washington', 'DC', '20500', 'US'])

    const tokens = () => form.requests.filter(r => r.includes('session_token')).map(r => /session_token=([\w-]+)/.exec(r)![1])
    expect(new Set(tokens()).size).toBe(1)
    // The next search is a session of its own.
    form.type(search(), '1600 pennsylv')
    await form.waitFor(() => new Set(tokens()).size === 2, 'a new session')
  }, 30_000)

  it('address-form biases by location where the host has one, and shows the API\'s own error', async () => {
    const mac = mountSample(formCode, 'AddressForm')
    await mac.settle(20)
    expect(mac.byTestID('sample-near-me')).toBeUndefined()

    const phone = mountSample(formCode, 'AddressForm', { platform: 'ios', craft: { location: { getCurrentPosition: async () => ({ latitude: 38.9, longitude: -77.03 }) } } })
    await phone.settle(20)
    phone.press(phone.byTestID('sample-near-me')!)
    await phone.waitFor(() => phone.byTestID('sample-status') !== undefined, 'location read')
    phone.type(phone.byTestID('sample-address-search')!, '1600 pennsy')
    await phone.waitFor(() => (phone.byTestID('sample-address-search')!.props.suggestions?.length ?? 0) > 0, 'suggestions shown')
    expect(phone.requests.at(-1)).toContain('lat=38.9&lng=-77.03')

    const revoked = mountSample(await compileSample('address-form', 'AddressForm', 'mapshq_pk_not_a_key'), 'AddressForm')
    await revoked.settle(20)
    revoked.type(revoked.byTestID('sample-address-search')!, '1600 pennsy')
    await revoked.waitFor(() => revoked.byTestID('sample-error') !== undefined, 'refused')
    const refused = await (await http.get('/v1/suggest?q=1600', { headers: { 'X-MapsHQ-Key': 'mapshq_pk_not_a_key' } })).json() as { detail: string }
    expect(revoked.texts()).toContain(refused.detail)
  }, 30_000)

  it('address-verify keeps the secret key in the Keychain and shows the API\'s verdict', async () => {
    const { key } = await testKey(['verify'])
    const secureStorage: Record<string, string> = {}
    const screen = mountSample(verifyCode, 'AddressVerify', { secureStorage })
    await screen.waitFor(() => screen.byTestID('verify-key-form') !== undefined, 'asks for a key')
    expect(screen.byTestID('verify-submit')).toBeUndefined()
    expect(screen.byTestID('verify-key')!.props.secureTextEntry).toBe(true)

    screen.type(screen.byTestID('verify-key')!, publishable)
    screen.press(screen.byTestID('verify-save-key')!)
    await screen.waitFor(() => screen.byTestID('verify-error') !== undefined, 'a publishable key is refused')
    expect(Object.values(screen.secureStorage)).toEqual([])

    screen.type(screen.byTestID('verify-key')!, key)
    screen.press(screen.byTestID('verify-save-key')!)
    await screen.waitFor(() => screen.byTestID('verify-submit') !== undefined, 'ready to verify')
    expect(Object.values(screen.secureStorage)).toEqual([key])

    const fill = (fields: Record<string, string>) => {
      for (const [name, value] of Object.entries(fields))
        screen.type(screen.byTestID(`verify-${name}`)!, value)
      screen.press(screen.byTestID('verify-submit')!)
    }
    // The wrong postcode is corrected, and the sample says so.
    fill({ line: '1600 Pennsylvania Ave NW', city: 'Washington', region: 'DC', postcode: '20501' })
    await screen.waitFor(() => screen.byTestID('verify-result') !== undefined, 'verdict shown')
    const body = { line: '1600 Pennsylvania Ave NW', city: 'Washington', region: 'DC', postalCode: '20501', country: 'US' }
    const answer = await (await http.post('/v1/verify', { body: JSON.stringify(body), headers: { 'X-MapsHQ-Key': key, 'Content-Type': 'application/json' } })).json() as any
    expect(answer.result.postalCode).toBe('20500')
    expect(screen.texts()).toContain(`Verdict: ${answer.deliverability.verdict}`)
    expect(screen.texts()).toContain(`Confidence: ${answer.result.confidence}`)
    expect(screen.texts()).toContain(`${answer.result.line}, Washington, DC 20500, US`)
    expect(screen.texts().some(t => t.startsWith(`Corrected: ${answer.deliverability.corrected_fields.join(', ')}`))).toBe(true)

    // What the API refuses is said in its words.
    fill({ city: '' })
    await screen.waitFor(() => screen.byTestID('verify-error') !== undefined, 'refused')
    expect(screen.texts()).toContain('city must not be empty')

    screen.press(screen.byTestID('verify-forget-key')!)
    await screen.waitFor(() => screen.byTestID('verify-key-form') !== undefined, 'asks again')
    expect(Object.values(screen.secureStorage)).toEqual([])
  }, 30_000)

  it('address-verify opens ready when the Keychain has the key', async () => {
    const { key } = await testKey(['verify'])
    const screen = mountSample(verifyCode, 'AddressVerify', { secureStorage: { 'mapshq.sample.secret_key': key } })
    await screen.waitFor(() => screen.byTestID('verify-submit') !== undefined, 'ready')
    expect(screen.byTestID('verify-key-form')).toBeUndefined()
  })
})
