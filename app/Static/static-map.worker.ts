/**
 * Draws static maps off the API's main thread (#165). A tile is asked of the
 * main thread, which holds the tile key and knows when one could not be read.
 */
import type { DrawRequest } from './draw'
import { drawStaticMap } from './draw'

declare const self: Worker

export type StaticWorkerRequest =
  | { type: 'draw', request: DrawRequest }
  | { type: 'tile', id: number, bytes: Uint8Array | null }

export type StaticWorkerReply =
  | { type: 'tile', id: number, url: string }
  | { type: 'drawn', png: Uint8Array, tiles: number }
  | { type: 'error', message: string }

const waiting = new Map<number, (bytes: Uint8Array | null) => void>()
let seq = 0

function reply(message: StaticWorkerReply): void {
  self.postMessage(message)
}

async function tile(url: string): Promise<Response> {
  const id = ++seq
  const bytes = await new Promise<Uint8Array | null>((resolve) => {
    waiting.set(id, resolve)
    reply({ type: 'tile', id, url })
  })
  return bytes?.length ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 })
}

self.onmessage = (event: MessageEvent<StaticWorkerRequest>) => {
  const message = event.data
  if (message.type === 'tile') {
    waiting.get(message.id)?.(message.bytes)
    waiting.delete(message.id)
    return
  }
  drawStaticMap(message.request, tile)
    .then(({ png, tiles }) => reply({ type: 'drawn', png, tiles }))
    .catch(error => reply({ type: 'error', message: error instanceof Error ? error.message : String(error) }))
}
