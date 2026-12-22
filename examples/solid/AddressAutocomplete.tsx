import type { Coordinates, Place } from '@mapshq/sdk'
import { createClient } from '@mapshq/sdk'
import { createSignal, For, Show } from 'solid-js'

export interface AddressAutocompleteProps {
  apiKey: string
  countries?: string[]
  proximity?: Coordinates
  onSelect: (place: Place) => void
}

export function AddressAutocomplete(props: AddressAutocompleteProps) {
  const session = createClient({ key: props.apiKey }).session()
  const [query, setQuery] = createSignal('')
  const [places, setPlaces] = createSignal<Place[]>([])
  const [error, setError] = createSignal('')
  let request: AbortController | undefined

  async function search(text: string) {
    setQuery(text)
    setError('')
    request?.abort()
    if (text.trim().length < 3) {
      setPlaces([])
      return
    }
    const { signal } = request = new AbortController()
    await new Promise(resolve => setTimeout(resolve, 150))
    if (signal.aborted) return
    try {
      const { results } = await session.suggest({ q: text, countries: props.countries, proximity: props.proximity, limit: 5 }, { signal })
      if (!signal.aborted) setPlaces(results)
    }
    catch (cause) {
      if (!signal.aborted) setError((cause as Error).message)
    }
  }

  async function pick(place: Place) {
    request?.abort()
    setQuery(place.text)
    setPlaces([])
    try {
      // Ends the session: every keystroke and this call are billed as one.
      props.onSelect(place.id ? (await session.retrieve(place.id)).results[0] : place)
    }
    catch (cause) {
      setError((cause as Error).message)
    }
  }

  return (
    <div>
      <input type="text" autocomplete="off" aria-label="Address" value={query()} onInput={e => void search(e.currentTarget.value)} />
      <ul>
        <For each={places()}>
          {(place: Place) => <li><button type="button" onClick={() => void pick(place)}>{place.text}</button></li>}
        </For>
      </ul>
      <Show when={error()}><p role="alert">{error()}</p></Show>
    </div>
  )
}
