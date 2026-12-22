import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { generateTwoFactorToken } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import { actingAs } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { clearUsageCache } from '../../app/Billing/usage'
import { MAX_RESULTS } from '../../resources/functions/playground/request'
import type { StudioTeam } from '../fixtures/studio'
import { compileStudio, mountStudio, studioTeam } from '../fixtures/studio'

/**
 * Studio's search screens against the server's own routes (#135, #136): the
 * request each one sends is one the API accepts, and the answer it draws is
 * the one the API gives.
 */
describe('Studio search screens on the real API', () => {
  let team: StudioTeam
  let code = ''

  async function units(): Promise<Record<string, number>> {
    await flushUsage()
    const rows = await db.selectFrom('usage_daily').select(['meter', 'source', 'count']).where('api_key_id', '=', team.key.id).execute() as Array<{ meter: string, source: string, count: number }>
    expect(rows.every(r => r.source === 'playground')).toBe(true)
    return Object.fromEntries(rows.map(r => [r.meter, Number(r.count)]))
  }

  beforeAll(async () => {
    const bundle = await compileStudio('Playground', 'QuickGeocode', 'Overview', 'SignIn', 'Main')
    expect(bundle.errors).toEqual([])
    code = bundle.code
    team = await studioTeam('native-contract')
  }, 90_000)
  beforeEach(() => resetThrottle())
  afterEach(unmountAllNativeScreens)

  it('caps limit where the server does', () => {
    expect(MAX_RESULTS).toBe(config.mapshq.params.maxLimit)
  })

  it('Playground: suggests, explains every result, retrieves, moves the map, and bills one session', async () => {
    const before = await units()
    const { view, clipboard } = mountStudio(code, 'Playground', team.user)
    await view.settle(50)
    const field = view.byTestID('playground-search')!
    view.type(field, '1600 pennsy')
    await view.waitFor(() => (view.byTestID('playground-search')!.props.suggestions?.length ?? 0) > 1, 'suggestions shown')
    expect(view.byTestID('playground-error')).toBeUndefined()

    const suggested = view.byTestID('playground-search')!.props.suggestions as Array<{ id: string, title: string, subtitle: string }>
    expect(suggested[0]).toMatchObject({ title: '1600 Pennsylvania Avenue NW', subtitle: 'Washington, DC 20500' })
    for (const row of suggested)
      expect(view.byTestID(`rank-${row.id}`)).toBeDefined()
    const parts = view.texts().filter(t => t.startsWith('confidence:'))
    expect(parts).toHaveLength(suggested.length)
    for (const text of parts)
      expect(text).toMatch(/^confidence: \w+ · text band: \d+ · distance: [\d.]+ · importance: [\d.]+ · house number: [\d.]+$/)
    expect(view.byTestID('playground-map')!.props.markers).toHaveLength(suggested.length)

    view.press(view.byTestID('playground-search')!, 'onSuggestionSelect', { id: suggested[0]!.id })
    await view.waitFor(() => view.byTestID('playground-selected') !== undefined, 'result shown')
    const map = view.byTestID('playground-map')!.props
    expect(map.animated).toBe(true)
    expect(map.region.center).toEqual({ latitude: 38.8977, longitude: -77.0365 })
    expect(map.markers).toHaveLength(1)
    expect(view.texts()).toContain('Confidence: rooftop')

    const after = await units()
    expect(after.suggest_sessions! - (before.suggest_sessions ?? 0)).toBe(1)
    expect(after.geocode_requests ?? 0).toBe(before.geocode_requests ?? 0)

    view.press(view.byTestID('playground-copy-curl')!)
    await view.waitFor(() => clipboard.length === 1, 'curl copied')
    expect(clipboard[0]).toContain(`/v1/retrieve/${encodeURIComponent(suggested[0]!.id)}`)
    expect(clipboard[0]).toContain('X-MapsHQ-Key: $MAPSHQ_KEY')
    for (const internal of ['debug', 'session_token', team.key.uuid, team.project.uuid])
      expect(clipboard[0]).not.toContain(internal)
  }, 30_000)

  it('Playground: sends every control in the form the API reads', async () => {
    const { view } = mountStudio(code, 'Playground', team.user)
    await view.settle(50)
    view.type(view.byTestID('playground-countries')!, 'US, de')
    view.type(view.byTestID('playground-limit')!, '1')
    view.type(view.byTestID('playground-types')!, 'address, nonsense')
    view.press(view.byTestID('playground-use-center')!, 'onValueChange', { value: true })
    view.type(view.byTestID('playground-search')!, '1600 pennsylvania')
    await view.waitFor(() => view.byTestID('playground-search')!.props.suggestions?.length === 1, 'one suggestion')
    const sent = view.requests.filter(r => r.includes('/api/playground/suggest')).at(-1)!
    for (const part of ['countries=us%2Cde', 'limit=1', 'types=address&', 'lat=48.8566', 'lng=2.3522'])
      expect(sent).toContain(part)

    view.press(view.byTestID('playground-use-center')!, 'onValueChange', { value: false })
    await view.waitFor(() => !view.requests.filter(r => r.includes('/api/playground/suggest')).at(-1)!.includes('lat='), 'bias dropped')
    expect(view.byTestID('playground-error')).toBeUndefined()
  }, 30_000)

  it('Playground: runs the search Quick Geocode opened it with', async () => {
    const { view } = mountStudio(code, 'Playground', team.user, { params: { q: '1600 Pennsylvania Avenue NW', id: 'mhq:address:1001:1600' } })
    await view.waitFor(() => view.byTestID('playground-selected') !== undefined, 'result shown')
    expect(view.byTestID('playground-search')!.props.value).toBe('1600 Pennsylvania Avenue NW')
    expect(view.byTestID('rank-mhq:address:1001:1600')).toBeDefined()
  }, 30_000)

  it('Quick Geocode: copies the chosen address, its point and the API\'s own JSON, on one session', async () => {
    const before = await units()
    const opened: any[] = []
    const { view, clipboard } = mountStudio(code, 'QuickGeocode', team.user, { craft: { desktop: { openWindow: async (o: unknown) => { opened.push(o); return { name: 'studio' } } } } })
    await view.waitFor(() => view.byTestID('qg-search') !== undefined, 'search ready')
    view.type(view.byTestID('qg-search')!, '1600 pennsy')
    await view.waitFor(() => (view.byTestID('qg-search')!.props.suggestions?.length ?? 0) > 0, 'suggestions shown')
    view.press(view.byTestID('qg-search')!, 'onSuggestionSelect', { id: 'mhq:address:1001:1600' })
    await view.waitFor(() => clipboard.length === 1, 'address copied')
    expect(clipboard[0]).toBe('1600 Pennsylvania Avenue NW, Washington, DC 20500')

    view.press(view.byTestID('qg-copy-latlng')!)
    await view.waitFor(() => clipboard.length === 2, 'point copied')
    expect(clipboard[1]).toBe('38.897700,-77.036500')
    view.press(view.byTestID('qg-copy-json')!)
    await view.waitFor(() => clipboard.length === 3, 'JSON copied')
    expect(JSON.parse(clipboard[2]!)).toMatchObject({ id: 'mhq:address:1001:1600', center: { lat: 38.8977, lng: -77.0365 }, properties: { postcode: '20500' } })

    const after = await units()
    expect(after.suggest_sessions! - before.suggest_sessions!).toBe(1)

    view.press(view.byTestID('qg-open-playground')!)
    expect(opened[0]).toMatchObject({ route: 'Playground', params: { id: 'mhq:address:1001:1600', q: clipboard[0] } })
  }, 30_000)

  it('Overview: every period loads, and its totals are the server\'s', async () => {
    const DAY = 86_400_000
    const day = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10)
    const add = async (at: string, meter: string, count: number) => await db.insertInto('usage_daily').values({ team_id: team.teamId, project_id: team.project.id, api_key_id: team.key.id, meter, day: at, source: 'playground', count } as never).execute()
    await add(day(29), 'reverse_requests', 40)
    await add(day(30), 'reverse_requests', 1000)
    await flushUsage()
    clearUsageCache()

    const { view } = mountStudio(code, 'Overview', team.user)
    await view.waitFor(() => view.byTestID('overview-ready') !== undefined, 'this period')
    const { actingAs } = await import('@stacksjs/testing')
    const report = await (await actingAs(team.user).get('/api/usage?daily=1')).json() as { meters: Array<{ meter: string, used: number }> }
    const used = (meter: string) => report.meters.find(m => m.meter === meter)!.used.toLocaleString()
    const stat = (id: string) => String(view.byTestID(id)!.children[0])
    expect(stat('stat-requests')).toBe(used('requests'))
    expect(stat('stat-sessions')).toBe(used('sessions'))

    view.press(view.byTestID('overview-period')!, 'onValueChange', { value: 'last_30_days' })
    await view.waitFor(() => view.byTestID('overview-ready') !== undefined && stat('stat-requests') === '40', 'thirty days, the thirty-first left out')

    view.press(view.byTestID('overview-period')!, 'onValueChange', { value: 'last_period' })
    await view.waitFor(() => view.requests.some(r => r.includes('period=previous')), 'last period asked for')
    await view.waitFor(() => view.byTestID('overview-loading') === undefined, 'last period loaded')
    expect(view.byTestID('overview-error')).toBeUndefined()

    view.press(view.byTestID('overview-refresh')!)
    const before = view.requests.length
    view.background()
    view.resume()
    await view.waitFor(() => view.requests.length > before, 'refreshed on focus')
  }, 30_000)

  it('SignIn: signs in, says why it cannot, and asks a two-factor account for its code', async () => {
    const PASSWORD = 'correct horse battery staple'
    const signIn = async () => {
      const { view } = mountStudio(code, 'SignIn', team.user, { signedOut: true })
      await view.settle()
      return view
    }
    const fill = (view: Awaited<ReturnType<typeof signIn>>, password: string) => {
      view.type(view.byTestID('signin-email')!, 'studio@native-contract.test')
      view.type(view.byTestID('signin-password')!, password)
      view.press(view.byTestID('signin-submit')!)
    }
    const stored = (view: Awaited<ReturnType<typeof signIn>>) => JSON.parse(view.secureStorage['mapshq.session'] ?? 'null') as { token: string, email: string } | null

    const plain = await signIn()
    fill(plain, 'not the password')
    await plain.waitFor(() => plain.byTestID('signin-error') !== undefined, 'wrong password explained')
    expect(plain.texts()).toContain('Invalid email or password.')
    expect(stored(plain)).toBeNull()
    fill(plain, PASSWORD)
    await plain.waitFor(() => plain.replaced.includes('Main'), 'signed in')
    expect(stored(plain)).toMatchObject({ email: 'studio@native-contract.test' })
    plain.unmount()

    const { secret } = await (await actingAs(team.user).post('/generate-two-factor-secret', {})).json() as { secret: string }
    const enabled = await actingAs(team.user).post('/enable-two-factor', { code: await generateTwoFactorToken(secret) })
    const { recoveryCodes } = await enabled.json() as { recoveryCodes: string[] }

    const protectedView = await signIn()
    fill(protectedView, PASSWORD)
    await protectedView.waitFor(() => protectedView.byTestID('signin-code') !== undefined, 'code asked for')
    expect(protectedView.replaced).toEqual([])
    expect(stored(protectedView)).toBeNull()
    expect(protectedView.byTestID('signin-password')).toBeUndefined()

    // A refused code uses up its challenge: back to the password, saying so.
    protectedView.type(protectedView.byTestID('signin-code')!, 'wrong-code-0000')
    protectedView.press(protectedView.byTestID('signin-submit')!)
    await protectedView.waitFor(() => protectedView.byTestID('signin-password') !== undefined, 'back to the password')
    expect(protectedView.texts()).toContain('That code was not accepted. Sign in again to get a new try.')

    fill(protectedView, PASSWORD)
    await protectedView.waitFor(() => protectedView.byTestID('signin-code') !== undefined, 'code asked for again')
    protectedView.type(protectedView.byTestID('signin-code')!, recoveryCodes[0]!)
    protectedView.press(protectedView.byTestID('signin-submit')!)
    await protectedView.waitFor(() => protectedView.replaced.includes('Main'), 'signed in with the code')
    expect(stored(protectedView)?.token).toBeTruthy()
  }, 60_000)

  it('says what the server said when it refuses, and what to do without a key', async () => {
    await db.updateTable('teams').set({ terms_version: null, terms_accepted_at: null } as never).where('id', '=', team.teamId).execute()
    try {
      const { view } = mountStudio(code, 'QuickGeocode', team.user)
      await view.waitFor(() => view.byTestID('qg-search') !== undefined, 'search ready')
      view.type(view.byTestID('qg-search')!, '1600 pennsy')
      await view.waitFor(() => view.byTestID('qg-error') !== undefined, 'refusal shown')
      expect(view.texts().join(' ')).toContain('terms')
    }
    finally {
      const { currentTermsVersion, recordTermsAcceptance } = await import('../../app/Legal/terms')
      await recordTermsAcceptance(team.teamId, currentTermsVersion())
    }

    const keyless = await studioTeam('native-contract-keyless', ['verify'])
    const { view } = mountStudio(code, 'Playground', keyless.user)
    await view.waitFor(() => view.byTestID('playground-error') !== undefined, 'missing key explained')
    expect(view.texts()).toContain('Your team has no active key with the geocode scope. Create one under Keys.')
  }, 60_000)
})
