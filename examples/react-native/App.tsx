import type { Place } from '@mapshq/sdk'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { AddressInput } from './AddressInput'

/** Your own server's route, which mints a client token with your secret key (`POST /v1/tokens`). */
const TOKEN_URL = 'https://your-server.example/mapshq-token'

export function App() {
  const [token, setToken] = useState('')
  const [chosen, setChosen] = useState<Place | null>(null)

  useEffect(() => {
    void fetch(TOKEN_URL).then(response => response.json()).then((body: { token: string }) => setToken(body.token))
  }, [])

  return (
    <View style={{ paddingTop: 64, paddingHorizontal: 16 }}>
      {token ? <AddressInput token={token} onSelect={setChosen} /> : <Text>Loading</Text>}
      {chosen && <Text>{chosen.text}</Text>}
    </View>
  )
}
