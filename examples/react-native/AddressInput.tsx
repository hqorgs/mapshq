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
