import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'

const ROOT = join(import.meta.dir, '..', '..')

let bundleCode = ''
let bundleIssues: Array<{ level?: string, message: string }> = []

beforeAll(async () => {
  const result = await compileNativeBundle({
    screens: {
      Keys: join(ROOT, 'resources/native/Keys.stx'),
      SignIn: join(ROOT, 'resources/native/SignIn.stx'),
    },
    initialScreen: 'Keys',
  })
  bundleCode = result.code
  bundleIssues = result.diagnostics.filter((d: { level?: string, message: string }) =>
    d.level === 'error' || (d.message !== 'dropped-subtree: style' && d.message !== 'dropped-subtree: script'),
  )
}, 30_000)

afterEach(unmountAllNativeScreens)

describe('MapsHQ Studio native API Keys screen (#134)', () => {
  it('renders a selectable native table, creates a key with one-time copy, and rotates/revokes with confirmation', async () => {
    expect(bundleIssues).toEqual([])
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-keys-1' }) }
    const clipboard: string[] = []
    const confirms: string[] = []
    const revokedIds: string[] = []
    const keyList = [
      {
        id: 'key-1',
        name: 'Web Checkout',
        kind: 'publishable',
        hint: 'mapshq_pk_ab12…99zz',
        scopes: ['geocode'],
        allowedOrigins: ['https://shop.example.com'],
        lastUsedAt: '2026-12-08T10:00:00Z',
        createdAt: '2026-12-01T00:00:00Z',
        revokedAt: null,
      },
      {
        id: 'key-0',
        name: 'Backend',
        kind: 'secret',
        hint: 'mapshq_sk_cd34…77yy',
        scopes: ['geocode', 'verify', 'batch', 'tiles', 'routing'],
        allowedOrigins: [],
        lastUsedAt: '2026-12-08T10:00:00Z',
        createdAt: '2026-12-01T00:00:00Z',
        revokedAt: null,
      },
    ]

    const screen = mountNativeScreen(bundleCode, 'Keys', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      native: (module, method, args) => {
        if (module === 'SecureStorage' && method === 'get')
          return keychain[String(args[0])] ?? null
        if (module === 'Clipboard' && method === 'write') {
          clipboard.push(String(args[0]))
          return true
        }
        return undefined
      },
      dialog: {
        confirm: async (opts: { title?: string }) => {
          confirms.push(String(opts?.title ?? ''))
          return true
        },
      },
      api: (path, init) => {
        if (path === '/api/projects')
          return { data: [{ uuid: 'proj-1', name: 'Main App' }, { uuid: 'proj-2', name: 'Staging' }] }
        if (path === '/api/projects/proj-1/keys' && (!init.method || init.method === 'GET'))
          return { data: keyList }
        if (path === '/api/projects/proj-1/keys' && init.method === 'POST') {
          const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
          keyList.push({
            id: 'key-2',
            name: body.name,
            kind: body.kind,
            hint: 'mapshq_pk_new1…4455',
            scopes: body.scopes,
            allowedOrigins: body.allowed_origins ?? null,
            lastUsedAt: null,
            createdAt: '2026-12-09T00:00:00Z',
            revokedAt: null,
          })
          return { key: 'mapshq_pk_new1_full_secret_once_4455' }
        }
        if (path === '/api/projects/proj-1/keys/key-1/revoke' && init.method === 'POST') {
          revokedIds.push('key-1')
          return { ok: true }
        }
        return {}
      },
    })

    await screen.waitFor(() => screen.byTestID('key-row-key-1') !== undefined, 'Keys table populated')

    const table = screen.byTestID('keys-table')!
    expect(table.type).toBe('FlatList')
    expect(table.props.selectionMode).toBe('single')
    expect(Array.isArray(table.props.columns)).toBe(true)
    expect(table.props.columns.length).toBe(6)
    // Studio's window opens 1024 points wide, and macOS adds 17 to each column.
    expect(table.props.columns.reduce((sum: number, column: { width: number }) => sum + column.width + 17, 0)).toBeLessThanOrEqual(730)
    // The host puts a cell under the column whose `key` its `column` names; any other cell is not drawn.
    const row = screen.byTestID('key-row-key-1')!
    expect(row.children.flatMap(cell => typeof cell === 'string' ? [] : [cell.props.column]))
      .toEqual(table.props.columns.map((column: { key?: string }) => column.key))
    // A long list of scopes says how many it leaves out; the pointer shows them all.
    const restrictions = screen.byTestID('key-row-key-0')!.children.flatMap(cell => typeof cell === 'string' || cell.props.column !== 'restrictions' ? [] : [cell])[0]!
    expect(screen.texts()).toContain('geocode, verify +3')
    expect(restrictions.props.tooltip).toBe('geocode, verify, batch, tiles, routing')
    expect(screen.texts()).toContain('geocode · 1 origin')
    expect(screen.byTestID('keys-project-picker')).toBeDefined()

    // Create a new key and verify one-time reveal + clipboard copy + disappear on Done
    screen.press(screen.byTestID('keys-new')!)
    await screen.waitFor(() => screen.byTestID('keys-create-name') !== undefined, 'Create key modal open')
    screen.type(screen.byTestID('keys-create-name')!, 'iOS Client')
    screen.type(screen.byTestID('keys-create-origins')!, 'https://ios.example.com')
    screen.press(screen.byTestID('keys-create-submit')!)

    await screen.waitFor(() => screen.byTestID('keys-revealed-value') !== undefined, 'One-time full key revealed')
    expect(screen.texts()).toContain('mapshq_pk_new1_full_secret_once_4455')
    screen.press(screen.byTestID('keys-copy-revealed')!)
    await screen.waitFor(() => clipboard.includes('mapshq_pk_new1_full_secret_once_4455'), 'Full key copied to clipboard')

    screen.press(screen.byTestID('keys-dismiss-revealed')!)
    await screen.waitFor(() => screen.byTestID('keys-revealed-value') === undefined, 'Revealed key cleared')
    expect(screen.texts()).not.toContain('mapshq_pk_new1_full_secret_once_4455')

    // Select row and revoke through confirmation dialog
    screen.press(table, 'onSelectionChange', { selectedKeys: ['key-1'] })
    await screen.settle(20)
    screen.press(screen.byTestID('keys-revoke')!)
    await screen.waitFor(() => revokedIds.includes('key-1'), 'Key revoked after confirmation')
    expect(confirms.some(t => t.includes('Web Checkout'))).toBe(true)
  }, 30_000)
})
