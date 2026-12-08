import { createClient, type PlaceFeature, type SuggestItem } from '@mapshq/sdk'
import { useEffect, useRef, useState } from 'react'

const client = createClient({
  key: process.env.NEXT_PUBLIC_MAPSHQ_KEY || process.env.MAPSHQ_KEY || '',
})

export function AddressAutocomplete({ onSelect }: { onSelect: (place: PlaceFeature) => void }) {
  const session = useRef(client.session())
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<SuggestItem[]>([])

  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setItems([])
      return
    }
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await session.current.suggest({ q: trimmed, limit: 5 }, { signal: ctrl.signal })
        setItems(res.results)
      }
      catch {
        // Ignore aborted requests
      }
    }, 150)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [query])

  async function pick(item: SuggestItem) {
    setQuery(item.label)
    setItems([])
    const { result } = await session.current.retrieve(item.id)
    onSelect(result)
  }

  return (
    <div>
      <input
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="Start typing an address..."
        aria-label="Address"
      />
      {items.length > 0 && (
        <ul role="listbox">
          {items.map(item => (
            <li key={item.id}>
              <button type="button" onClick={() => pick(item)}>{item.label}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
