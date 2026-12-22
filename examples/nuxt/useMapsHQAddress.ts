import type { Place } from '@mapshq/sdk'
import { createClient } from '@mapshq/sdk'

/** Address search for a Nuxt component. The key is `runtimeConfig.public.mapshqKey`. */
export function useMapsHQAddress(options: { countries?: string[] } = {}) {
  const { public: { mapshqKey } } = useRuntimeConfig()
  const session = createClient({ key: String(mapshqKey) }).session()
  const places = ref<Place[]>([])
  const error = ref('')
  let request: AbortController | undefined

  async function search(text: string): Promise<void> {
    error.value = ''
    request?.abort()
    if (text.trim().length < 3) {
      places.value = []
      return
    }
    const { signal } = request = new AbortController()
    await new Promise(resolve => setTimeout(resolve, 150))
    if (signal.aborted) return
    try {
      const { results } = await session.suggest({ q: text, countries: options.countries, limit: 5 }, { signal })
      if (!signal.aborted) places.value = results
    }
    catch (cause) {
      if (!signal.aborted) error.value = (cause as Error).message
    }
  }

  /** The whole address for a suggestion. Ends the session, so the search is billed once. */
  async function pick(place: Place): Promise<Place> {
    request?.abort()
    places.value = []
    return place.id ? (await session.retrieve(place.id)).results[0] : place
  }

  return { places, error, search, pick }
}
