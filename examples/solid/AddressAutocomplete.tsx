import { createClient, type PlaceFeature, type SuggestItem } from '@mapshq/sdk'
import { createSignal, For, Show } from 'solid-js'

export function AddressAutocomplete(props: { apiKey: string, onSelect: (place: PlaceFeature) => void }) {
  const client = createClient({ key: props.apiKey })
  const session = client.session()
  const [query, setQuery] = createSignal('')
  const [items, setItems] = createSignal<SuggestItem[]>([])
  let timer: ReturnType<typeof setTimeout> | undefined

  function handleInput(val: string) {
    setQuery(val)
    clearTimeout(timer)
    if (val.trim().length < 2) {
      setItems([])
      return
    }
    timer = setTimeout(async () => {
      const res = await session.suggest({ q: val.trim(), limit: 5 })
      setItems(res.results)
    }, 150)
  }

  async function pick(item: SuggestItem) {
    setQuery(item.label)
    setItems([])
    const { result } = await session.retrieve(item.id)
    props.onSelect(result)
  }

  return (
    <div>
      <input
        type="search"
        value={query()}
        onInput={e => handleInput(e.currentTarget.value)}
        placeholder="Start typing an address..."
        aria-label="Address"
      />
      <Show when={items().length > 0}>
        <ul role="listbox">
          <For each={items()}>
            {item => (
              <li>
                <button type="button" onClick={() => pick(item)}>{item.label}</button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
