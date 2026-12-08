import { createClient, type PlaceFeature, type SuggestItem } from '@mapshq/sdk'

/**
 * Nuxt 3 composable for MapsHQ session-based address autocomplete.
 * Configure `runtimeConfig.public.mapshqKey` from `MAPSHQ_KEY`.
 */
export function useMapsHQAddress(apiKey: string) {
  const client = createClient({ key: apiKey })
  const session = client.session()

  async function suggest(q: string, countries?: string[]): Promise<SuggestItem[]> {
    if (q.trim().length < 2) return []
    const res = await session.suggest({ q: q.trim(), countries, limit: 5 })
    return res.results
  }

  async function retrieve(id: string): Promise<PlaceFeature> {
    const res = await session.retrieve(id)
    return res.result
  }

  return { suggest, retrieve, resetSession: () => session.reset() }
}
