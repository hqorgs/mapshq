import { afterEach, describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'

const ROOT = join(import.meta.dir, '..', '..')
const EXAMPLES_DIR = join(ROOT, 'examples/native')

afterEach(unmountAllNativeScreens)

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory())
      out.push(...walk(full))
    else
      out.push(full)
  }
  return out
}

describe('native sample apps (#138)', () => {
  it('commits zero real API key values anywhere under examples/native/', () => {
    const files = walk(EXAMPLES_DIR)
    expect(files.length).toBeGreaterThanOrEqual(8)
    for (const file of files) {
      const content = readFileSync(file, 'utf8')
      expect(content).not.toMatch(/mapshq_(?:pk|sk)_[A-Za-z0-9]{12,}/)
      expect(content).not.toMatch(/mapshq_(?:pk|sk)_[A-Za-z0-9]{12,}/)
    }
  })

  it('compiles address-form, warns when MAPSHQ_KEY is missing, and fills all structured fields on select', async () => {
    const compiled = await compileNativeBundle({
      screens: { AddressForm: join(EXAMPLES_DIR, 'address-form/resources/native/AddressForm.stx') },
      initialScreen: 'AddressForm',
    })
    const errors = compiled.diagnostics.filter((d: { level?: string }) => d.level === 'error')
    expect(errors).toEqual([])

    // Missing key -> clear error message
    const noKey = mountNativeScreen(compiled.code, 'AddressForm', {
      platform: 'macos',
      appURL: 'https://api.mapshq.org',
    })
    await noKey.waitFor(() => noKey.byTestID('sample-error') !== undefined, 'Missing key error shown')
    expect(noKey.texts().some(t => t.includes('MAPSHQ_KEY'))).toBe(true)
    noKey.unmount()

    // With publishable key -> suggest + retrieve fills all address fields
    let suggestToken = ''
    let retrieveToken = ''
    const form = mountNativeScreen(compiled.code, 'AddressForm', {
      platform: 'macos',
      appURL: 'https://api.mapshq.org',
      apiBase: 'https://api.mapshq.org',
      params: { apiKey: 'test-publishable-key' },
      api: (path) => {
        if (path.startsWith('/v1/suggest')) {
          suggestToken = new URLSearchParams(path.split('?')[1] ?? '').get('session_token') ?? ''
          return {
            features: [{
              id: 'us:ny:350-5th',
              properties: { name: '350 5th Ave Apt 4B', place_formatted: 'New York, NY 10118' },
            }],
          }
        }
        if (path.startsWith('/v1/retrieve/')) {
          retrieveToken = new URLSearchParams(path.split('?')[1] ?? '').get('session_token') ?? ''
          return {
            feature: {
              id: 'us:ny:350-5th',
              geometry: { type: 'Point', coordinates: [-73.9857, 40.7484] },
              properties: {
                full_address: '350 5th Ave Apt 4B, New York, NY 10118, US',
                house_number: '350',
                street: '5th Ave',
                unit: 'Apt 4B',
                city: 'New York',
                region: 'NY',
                postcode: '10118',
                country_code: 'US',
              },
            },
          }
        }
        return {}
      },
    })
    await form.settle(20)
    const search = form.byTestID('sample-address-search')!
    form.type(search, '350 5th ave')
    await form.waitFor(() => suggestToken.length > 0, 'Suggest called')

    form.press(search, 'onSuggestionSelect', { id: 'us:ny:350-5th' })
    await form.waitFor(() => form.byTestID('field-street')?.props.value === '5th Ave', 'Address fields populated')
    expect(retrieveToken).toBe(suggestToken)
    expect(form.byTestID('field-house-number')?.props.value).toBe('350')
    expect(form.byTestID('field-unit')?.props.value).toBe('Apt 4B')
    expect(form.byTestID('field-city')?.props.value).toBe('New York')
    expect(form.byTestID('field-region')?.props.value).toBe('NY')
    expect(form.byTestID('field-postcode')?.props.value).toBe('10118')
    expect(form.byTestID('field-country')?.props.value).toBe('US')
  }, 30_000)

  it('compiles address-verify and posts structured input to POST /v1/verify', async () => {
    const compiled = await compileNativeBundle({
      screens: { AddressVerify: join(EXAMPLES_DIR, 'address-verify/resources/native/AddressVerify.stx') },
      initialScreen: 'AddressVerify',
    })
    const errors = compiled.diagnostics.filter((d: { level?: string }) => d.level === 'error')
    expect(errors).toEqual([])

    const screen = mountNativeScreen(compiled.code, 'AddressVerify', {
      platform: 'macos',
      appURL: 'https://api.mapshq.org',
      apiBase: 'https://api.mapshq.org',
      params: { apiKey: 'test-verify-key' },
      api: (path, init) => {
        if (path === '/v1/verify' && init.method === 'POST') {
          return {
            verdict: 'deliverable',
            confidence: 'rooftop',
            normalized: { full_address: '1600 Pennsylvania Avenue NW, Washington, DC 20500, US' },
          }
        }
        return {}
      },
    })
    await screen.settle(20)
    screen.type(screen.byTestID('verify-line1')!, '1600 Pennsylvania Ave NW')
    screen.type(screen.byTestID('verify-city')!, 'Washington')
    screen.type(screen.byTestID('verify-postcode')!, '20500')
    screen.press(screen.byTestID('verify-submit')!)

    await screen.waitFor(() => screen.byTestID('verify-result') !== undefined, 'Verification verdict rendered')
    expect(screen.texts()).toContain('Verdict: deliverable')
    expect(screen.texts()).toContain('Confidence: rooftop')
    expect(screen.texts()).toContain('1600 Pennsylvania Avenue NW, Washington, DC 20500, US')
  }, 30_000)
})
