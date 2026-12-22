<script lang="ts">
  import type { Coordinates, Place } from '@mapshq/sdk'
  import { createClient } from '@mapshq/sdk'

  export let apiKey: string
  export let countries: string[] | undefined = undefined
  export let proximity: Coordinates | undefined = undefined
  export let onSelect: (place: Place) => void = () => {}

  const session = createClient({ key: apiKey }).session()
  let query = ''
  let places: Place[] = []
  let error = ''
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
      onSelect(place.id ? (await session.retrieve(place.id)).results[0] : place)
    }
    catch (cause) {
      error = (cause as Error).message
    }
  }
</script>

<input type="text" autocomplete="off" aria-label="Address" bind:value={query} on:input={search} />
<ul>
  {#each places as place (place.id ?? place.text)}
    <li><button type="button" on:click={() => pick(place)}>{place.text}</button></li>
  {/each}
</ul>
{#if error}<p role="alert">{error}</p>{/if}
