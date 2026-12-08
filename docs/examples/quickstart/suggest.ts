// Quickstart (docs/quickstart.md): suggest while someone types, then retrieve the one they chose.
// Run by tests/docs/examples.test.ts against the local API.

// #region suggest
interface Suggestion {
  id: string
  text: string
  placeType: string
  center: { lat: number, lng: number }
  properties: { confidence: 'rooftop' | 'interpolated' | 'street', [key: string]: unknown }
}

interface Options {
  key: string
  /** One per address being typed: every suggest for it and the retrieve that ends it share it. */
  sessionToken: string
  baseUrl?: string
  fetch?: typeof fetch
}

async function call(path: string, params: Record<string, string>, options: Options): Promise<any> {
  const url = new URL(path, options.baseUrl ?? 'https://api.mapshq.org')
  for (const [name, value] of Object.entries({ ...params, session_token: options.sessionToken }))
    url.searchParams.set(name, value)
  const response = await (options.fetch ?? fetch)(url, { headers: { 'X-MapsHQ-Key': options.key } })
  if (!response.ok) {
    const problem = await response.json()
    throw new Error(`${problem.code}: ${problem.detail ?? problem.title}`)
  }
  return response.json()
}

/** Suggestions for what has been typed so far: call it on every keystroke. */
export async function suggest(q: string, options: Options): Promise<Suggestion[]> {
  const { results } = await call('/v1/suggest', { q }, options)
  return results
}

/** The full result for the suggestion picked. Ends the session: it is billed as one. */
export async function retrieve(id: string, options: Options): Promise<Suggestion | null> {
  const { results } = await call(`/v1/retrieve/${encodeURIComponent(id)}`, {}, options)
  return results[0] ?? null
}
// #endregion suggest

// #region usage
export async function example(key: string, overrides: Partial<Options> = {}): Promise<Suggestion | null> {
  const options = { key, sessionToken: crypto.randomUUID(), ...overrides }
  const suggestions = await suggest('1600 pennsylvania', options)
  return suggestions[0] ? retrieve(suggestions[0].id, options) : null
}
// #endregion usage
