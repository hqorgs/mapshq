# React Native address autocomplete (#120)

Use MapsHQ address typeahead in React Native and Expo apps with `@mapshq/sdk`.

## Install

```bash
bun add @mapshq/sdk
```

## Example component

This is [`examples/react-native/AddressInput.tsx`](../../examples/react-native/AddressInput.tsx).

```tsx
import type { Coordinates, Place } from '@mapshq/sdk'
import { createClient } from '@mapshq/sdk'
import { useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, Text, TextInput, View } from 'react-native'

export interface AddressInputProps {
  /** A short-lived client token from your server (`POST /v1/tokens`). */
  token: string
  countries?: string[]
  proximity?: Coordinates
  onSelect: (place: Place) => void
}

export function AddressInput({ token, countries, proximity, onSelect }: AddressInputProps) {
  const session = useMemo(() => createClient({ key: token }).session(), [token])
  const request = useRef<AbortController | null>(null)
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Place[]>([])
  const [error, setError] = useState('')

  async function search(text: string) {
    setQuery(text)
    setError('')
    request.current?.abort()
    if (text.trim().length < 3) {
      setPlaces([])
      return
    }
    const { signal } = request.current = new AbortController()
    await new Promise<void>(resolve => setTimeout(resolve, 150))
    if (signal.aborted) return
    try {
      const { results } = await session.suggest({ q: text, countries, proximity, limit: 5 }, { signal })
      if (!signal.aborted) setPlaces(results)
    }
    catch (cause) {
      if (!signal.aborted) setError((cause as Error).message)
    }
  }

  async function pick(place: Place) {
    request.current?.abort()
    setQuery(place.text)
    setPlaces([])
    try {
      // Ends the session: every keystroke and this call are billed as one.
      onSelect(place.id ? (await session.retrieve(place.id)).results[0] : place)
    }
    catch (cause) {
      setError((cause as Error).message)
    }
  }

  return (
    <View>
      <TextInput accessibilityLabel="Address" value={query} onChangeText={(text: string) => void search(text)} />
      <FlatList
        data={places}
        keyExtractor={(place: Place) => place.id ?? place.text}
        renderItem={({ item }: { item: Place }) => (
          <Pressable onPress={() => void pick(item)}><Text>{item.text}</Text></Pressable>
        )}
      />
      {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    </View>
  )
}
```

## Props and events

| Name | Type | Description |
|---|---|---|
| `token` | `string` | A client token from your server, `mapshq_tok_...` (below) |
| `countries` | `string[]` | Only these countries (ISO 3166-1 alpha-2) |
| `proximity` | `{ lat: number, lng: number }` | Prefer addresses near this point |
| `onSelect` | `(place: Place) => void` | Called with the chosen address |

## What you get

A `Place`, such as:

```json
{
  "id": "...",
  "text": "Unter den Linden 1, 10117 Berlin",
  "center": { "lat": 52.5171, "lng": 13.3966 },
  "placeType": "address",
  "properties": {
    "house_number": "1",
    "street": "Unter den Linden",
    "postcode": "10117",
    "city": "Berlin",
    "state": "Berlin",
    "country_code": "de",
    "confidence": "rooftop"
  }
}
```

A part the data does not have is `null`.

## Key and session rules

- A publishable key (`mapshq_pk_...`) works only from the web origins it allows, and an app has none.
  Have your server mint a client token (`mapshq_tok_...`) with its secret key and give it to the app;
  tokens last up to an hour:

  ```ts
  const { token } = await maps.createToken({ scopes: ['geocode'], ttl_seconds: 3600 })
  ```

- `client.session()` gives one search's keystrokes and its `retrieve` the same token, so they are
  billed as one session, and starts a new one after each `retrieve`.
