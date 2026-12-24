<script lang="ts">
  import type { Coordinates, Place } from '@mapshq/sdk'
  import { createClient } from '@mapshq/sdk'

  interface Props {
    apiKey: string
    countries?: string[]
    proximity?: Coordinates
    onSelect?: (place: Place) => void
  }
  const { apiKey, countries, proximity, onSelect }: Props = $props()

  const session = $derived(createClient({ key: apiKey }).session())
  let query = $state('')
  let places = $state<Place[]>([])
  let error = $state('')
  let request: AbortController | undefined

  async function search() {
    error = ''
    request?.abort()
    if (query.trim().length < 3) {
      places = []
      return
    }
    const { signal } = request = new AbortController()
    await new Promise(resolve => setTimeout(resolve, 150))
    if (signal.aborted) return
    try {
      const { results } = await session.suggest({ q: query, countries, proximity, limit: 5 }, { signal })
      if (!signal.aborted) places = results
    }
    catch (cause) {
      if (!signal.aborted) error = (cause as Error).message
    }
  }

  async function pick(place: Place) {
    request?.abort()
    query = place.text
    places = []
    try {
      // Ends the session: every keystroke and this call are billed as one.
      onSelect?.(place.id ? (await session.retrieve(place.id)).results[0] : place)
    }
    catch (cause) {
      error = (cause as Error).message
    }
  }
</script>

<input type="text" autocomplete="off" aria-label="Address" bind:value={query} oninput={search} />
<ul>
  {#each places as place (place.id ?? place.text)}
    <li><button type="button" onclick={() => pick(place)}>{place.text}</button></li>
  {/each}
</ul>
{#if error}<p role="alert">{error}</p>{/if}
