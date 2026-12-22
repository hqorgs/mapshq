# React Native address autocomplete (#120)

Use MapsHQ address typeahead in React Native and Expo apps with `@mapshq/sdk`.

## Install

```bash
bun add @mapshq/sdk
```

## Example component

See the full runnable example at [`examples/react-native/AddressInput.tsx`](../../examples/react-native/AddressInput.tsx).

```tsx
import { MapsHQ } from '@mapshq/sdk'
import { useMemo, useState } from 'react'
import { FlatList, Pressable, Text, TextInput, View } from 'react-native'

export function AddressInput({ apiKey, onSelect }: { apiKey: string, onSelect: (place: unknown) => void }) {
  const client = useMemo(() => new MapsHQ({ apiKey }), [apiKey])
  const [sessionToken, setSessionToken] = useState(() => `${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const [items, setItems] = useState<Array<{ id: string, text: string }>>([])

  async function onChangeText(q: string) {
    if (q.trim().length < 3) {
      setItems([])
      return
    }
    const { results } = await client.suggest({ q, session_token: sessionToken, limit: 5 })
    setItems(results)
  }

  async function pick(id: string) {
    const place = await client.retrieve(id, { session_token: sessionToken })
    setSessionToken(`${Date.now()}-${Math.random().toString(36).slice(2)}`)
    setItems([])
    onSelect(place)
  }

  return (
    <View>
      <TextInput placeholder="Street address" onChangeText={t => void onChangeText(t)} />
      <FlatList
        data={items}
        keyExtractor={item => item.id}
        renderItem={({ item }) => (
          <Pressable onPress={() => void pick(item.id)}><Text>{item.text}</Text></Pressable>
        )}
      />
    </View>
  )
}
```

## Props & events

| Name | Type | Description |
|---|---|---|
| `apiKey` | `string` | Publishable key (`mapshq_pk_*`) with `geocode` scope |
| `countries` | `string[]` | Optional ISO-2 country filter |
| `proximity` | `{ lat: number, lng: number }` | Optional device GPS bias coordinates |
| `onSelect` | `(place: GeocodingResult) => void` | Invoked when a suggestion is selected and retrieved |
