<script lang="ts">
  import { createClient, type PlaceFeature, type SuggestItem } from '@mapshq/sdk'

  export let apiKey: string = import.meta.env.VITE_MAPSHQ_KEY || ''
  export let onSelect: (place: PlaceFeature) => void = () => {}

  const client = createClient({ key: apiKey })
  const session = client.session()

  let query = ''
  let items: SuggestItem[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  function onInput() {
    clearTimeout(timer)
    if (query.trim().length < 2) {
      items = []
      return
    }
    timer = setTimeout(async () => {
      const res = await session.suggest({ q: query.trim(), limit: 5 })
      items = res.results
    }, 150)
  }

  async function pick(item: SuggestItem) {
    query = item.label
    items = []
    const { result } = await session.retrieve(item.id)
    onSelect(result)
  }
</script>

<div>
  <input type="search" bind:value={query} on:input={onInput} placeholder="Start typing an address..." aria-label="Address" />
  {#if items.length > 0}
    <ul role="listbox">
      {#each items as item (item.id)}
        <li><button type="button" on:click={() => pick(item)}>{item.label}</button></li>
      {/each}
    </ul>
  {/if}
</div>
