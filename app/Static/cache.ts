/**
 * Finished static maps, kept in memory (#165). A map in an email or on a
 * receipt is asked for again by everyone who opens it, and drawing one takes a
 * second or two and a place in the worker queue.
 *
 * The key is everything the image depends on: the parsed request, so two ways
 * of writing one map share an entry, and the tile archive it was drawn from,
 * so a new planet build is drawn anew. Requests for the same map that arrive
 * together share one drawing. A failure is never kept.
 *
 * It sits inside the action, after the key, limits and metering: a repeat is
 * authenticated and billed like the first.
 */

import type { TileReaderOptions } from '../Tiles/TileReader'
import type { StaticRenderRequest, StaticRenderResult } from './Renderer'
import { LruCacheStore } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { tileSource } from '../Tiles/TileReader'
import { renderStaticPng } from './Renderer'

export interface StaticMapAnswer {
  map: StaticRenderResult
  cache: 'hit' | 'miss'
}

let store: LruCacheStore | undefined
const pending = new Map<string, Promise<StaticRenderResult>>()

function kept(): LruCacheStore {
  const { entries, bytes, ttlSeconds } = config.mapshq.static.cache
  store ??= new LruCacheStore({
    maxKeys: entries,
    maxBytes: bytes,
    stdTTL: ttlSeconds,
    sizeOf: value => (value as StaticRenderResult).png.byteLength,
    // The PNG is only ever read.
    useClones: false,
  })
  return store
}

/** The map from memory, or drawn and kept. */
export async function staticMap(request: StaticRenderRequest, options: TileReaderOptions = {}): Promise<StaticMapAnswer> {
  const { template } = await tileSource(options)
  const key = new Bun.CryptoHasher('sha256').update(JSON.stringify([
    template,
    request.style,
    request.center ?? null,
    request.zoom ?? null,
    request.width,
    request.height,
    request.pixelRatio,
    request.markers,
    request.paths,
  ])).digest('hex')

  const maps = kept()
  const map = await maps.get<StaticRenderResult>(key)
  if (map)
    return { map, cache: 'hit' }

  let drawing = pending.get(key)
  if (!drawing) {
    drawing = renderStaticPng(request, options)
      .then(async (drawn) => {
        await maps.set<StaticRenderResult>(key, drawn)
        return drawn
      })
      .finally(() => pending.delete(key))
    pending.set(key, drawing)
  }
  return { map: await drawing, cache: 'miss' }
}

/** Drop every kept map (tests). */
export function forgetStaticMaps(): void {
  store = undefined
  pending.clear()
}
