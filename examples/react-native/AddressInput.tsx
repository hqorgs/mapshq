import { createClient, type PlaceFeature, type SuggestItem } from '@mapshq/sdk'
import { useRef, useState } from 'react'
import { FlatList, Pressable, Text, TextInput, View } from 'react-native'

export function AddressInput({ apiKey, onSelect }: { apiKey: string, onSelect: (place: PlaceFeature) => void }) {
  const client = useRef(createClient({ key: apiKey }))
  const session = useRef(client.current.session())
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<SuggestItem[]>([])

  async function onChangeText(text: string) {
    setQuery(text)
    if (text.trim().length < 2) {
      setItems([])
      return
    }
    const res = await session.current.suggest({ q: text.trim(), limit: 5 })
    setItems(res.results)
  }

  async function pick(item: SuggestItem) {
    setQuery(item.label)
    setItems([])
    const { result } = await session.current.retrieve(item.id)
    onSelect(result)
  }

  return (
    <View>
      <TextInput
        value={query}
        onChangeText={onChangeText}
        placeholder="Start typing an address..."
        accessibilityLabel="Address"
      />
      <FlatList
        data={items}
        keyExtractor={item => item.id}
        renderItem={({ item }) => (
          <Pressable onPress={() => pick(item)}>
            <Text>{item.label}</Text>
          </Pressable>
        )}
      />
    </View>
  )
}
