/**
 * Imports one shard of an index over and over until told to stop, off the
 * thread that is being measured (#6): in production the import is a process
 * of its own beside the API. Every round loads the same shard into a new
 * collection and drops it, through the production index and importer.
 */

import type { StreetDocument } from '../../Search/StreetIndex'
import type { ImportShardMessage, ImportShardReply } from './latencyTarget'
import { overridesReady } from '@stacksjs/config'
import { useTypesense } from '@stacksjs/search-engine'
import { TypesenseStreetIndex } from '../../Search/TypesenseStreetIndex'
import { benchDocuments, pointAtBenchEngine } from './latencyTarget'

declare const self: Worker

const post = (reply: ImportShardReply): void => self.postMessage(reply)
let stopped = false

async function run(message: Extract<ImportShardMessage, { type: 'start' }>): Promise<void> {
  // A worker reads the app's config for itself, and it is not there at once.
  await overridesReady
  pointAtBenchEngine(message.port)
  const index = new TypesenseStreetIndex(await useTypesense())
  let sent = 0
  async function* shard(): AsyncGenerator<StreetDocument> {
    let position = 0
    for await (const doc of benchDocuments(message.source)) {
      if (stopped)
        return
      if (position++ % message.shards === 0) {
        if (++sent === 1)
          post({ type: 'importing' })
        yield doc
      }
    }
  }
  for (let round = 0; !stopped; round++) {
    const release = `bench_b2_next_${round}`
    await index.createRelease(release)
    const before = sent
    const result = await index.import(release, shard())
    await index.drop(release)
    if (result.failed)
      throw new Error(`${result.failed} documents were refused, first: ${result.errors[0]}`)
    if (sent === before && !stopped)
      throw new Error('the shard has no documents')
  }
  post({ type: 'stopped', documents: sent })
}

self.onmessage = (event: MessageEvent<ImportShardMessage>) => {
  if (event.data.type === 'stop') {
    stopped = true
    return
  }
  run(event.data).catch(error => post({ type: 'failed', message: error instanceof Error ? error.message : String(error) }))
}

post({ type: 'ready' })
