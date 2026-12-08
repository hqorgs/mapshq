import { KvProvider } from '@stacksjs/ts-cloud/kv'

/**
 * Cloudflare's KV account API, in memory: namespaces, key listing with
 * metadata, bulk writes and bulk deletes. Every write is recorded, so a test
 * can tell a run that changed nothing from one that rewrote everything.
 */
export function fakeKv(account: string) {
  const BASE = `/client/v4/accounts/${account}/storage/kv/namespaces`
  const namespaces = new Map<string, { title: string, entries: Map<string, { value: string, metadata?: unknown, expiration?: number }> }>()
  const writes: Array<{ method: string, path: string, body: unknown }> = []
  const ok = (result: unknown, info: Record<string, unknown> = {}) => Response.json({ success: true, errors: [], messages: [], result, result_info: info })

  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input)
    const method = (init.method ?? 'GET').toUpperCase()
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    if (method !== 'GET')
      writes.push({ method, path: url.pathname, body })
    if (url.pathname === BASE && method === 'GET')
      return ok([...namespaces].map(([id, ns]) => ({ id, title: ns.title })))
    if (url.pathname === BASE && method === 'POST') {
      const id = `ns${namespaces.size + 1}`
      namespaces.set(id, { title: body.title, entries: new Map() })
      return ok({ id, title: body.title })
    }
    const match = url.pathname.slice(BASE.length).match(/^\/([^/]+)\/(keys|bulk|bulk\/delete)$/)
    const ns = match && namespaces.get(match[1]!)
    if (!ns)
      return Response.json({ success: false, errors: [{ code: 10013, message: 'namespace not found' }], messages: [], result: null }, { status: 404 })
    if (match[2] === 'keys')
      return ok([...ns.entries].map(([name, e]) => ({ name, ...(e.metadata ? { metadata: e.metadata } : {}), ...(e.expiration ? { expiration: e.expiration } : {}) })), { cursor: '' })
    if (match[2] === 'bulk') {
      for (const entry of body) ns.entries.set(entry.key, { value: entry.value, metadata: entry.metadata, expiration: entry.expiration })
      return ok({ successful_key_count: body.length, unsuccessful_keys: [] })
    }
    for (const key of body) ns.entries.delete(key)
    return ok({ successful_key_count: body.length, unsuccessful_keys: [] })
  }

  const entries = () => namespaces.values().next().value?.entries ?? new Map()
  return { fetch, writes, namespaces, entries, kv: new KvProvider({ apiToken: 'tok', accountId: account, fetch }) }
}
