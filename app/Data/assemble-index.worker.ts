/**
 * Writes one of a release's search files off the build's own thread
 * (`assembleRelease`, #369). SQLite holds the thread it writes on, so two
 * files are written at once only from two threads.
 */

import type { AssembleIndexMessage, AssembleIndexReply } from './Assemble'
import { overridesReady } from '@stacksjs/config'
import { streamStreetDocuments } from '../Search/release'
import { buildPrefixIndex } from '../Search/SqlitePrefixStreetIndex'
import { buildTier1File } from '../Search/SqliteStreetIndex'

declare const self: Worker

async function write({ index, dir, release, file }: AssembleIndexMessage): Promise<number> {
  // A worker reads the app's config for itself, and it is not there at once.
  await overridesReady
  if (index === 'prefix')
    return (await buildPrefixIndex(file, streamStreetDocuments(dir), release)).imported
  const tier1 = await buildTier1File(dir, release, streamStreetDocuments(dir))
  if (tier1.failed)
    throw new Error(`${tier1.failed} documents did not go into ${tier1.file}: ${tier1.errors.slice(0, 3).join('; ')}`)
  return tier1.imported
}

self.onmessage = async (event: MessageEvent<AssembleIndexMessage>) => {
  const reply = await write(event.data).then(
    (imported): AssembleIndexReply => ({ imported }),
    (error: unknown): AssembleIndexReply => ({ error: error instanceof Error ? error.message : String(error) }),
  )
  self.postMessage(reply)
}

self.postMessage({ ready: true } satisfies AssembleIndexReply)
