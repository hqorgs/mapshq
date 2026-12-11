// `buddy maps:load --release <id>`: make a local release the one both tiers serve (#15, #41).
// Checks the release manifest (#39), every Tier 1 document and the Tier 2 manifests first, then writes the
// release pointer. The memory engine loads the pointed-at release on first use;
// engines with their own storage import it here (Typesense: #46).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { MANIFEST_FILE, readManifest, verifyRelease } from '../Data/Manifest'
import { readRelease } from '../Search/AddressStore'
import { createStreetIndex } from '../Search/engine'
import { MemoryStreetIndex } from '../Search/MemoryStreetIndex'
import { activateRelease, loadRelease, releaseDir, streamStreetDocuments } from '../Search/release'
import { assertPointerChangeAllowed } from '../Support/environment'

interface Options { release: string, dir?: string }

export default defineCommand((cli) => {
  cli
    .command('maps:load', 'Make a local index release the one the API serves')
    .option('--release <id>', 'Release id, a directory under config.mapshq.artifacts.path')
    .option('--dir <path>', 'Release directory, when it is not under the artifacts path')
    .action(async (options: Options) => {
      try {
        if (!options.release)
          throw new Error('--release is required')
        assertPointerChangeAllowed('maps:load', options.release)
        const dir = options.dir ?? releaseDir(options.release)

        // The manifest (#39): every file present with the checksum it was built with,
        // and versions this code reads. A release from before manifests loads with a warning.
        if (existsSync(join(dir, MANIFEST_FILE))) {
          const manifest = readManifest(dir)
          if (manifest.release !== options.release)
            throw new Error(`${dir} holds release ${manifest.release}, not ${options.release}`)
          const problems = await verifyRelease(dir, manifest)
          if (problems.length)
            throw new Error(`${dir} does not match its manifest: ${problems.join('; ')}`)
          log.info(`Manifest: ${manifest.files.length} files verified`)
        }
        else {
          log.warn(`${dir} has no ${MANIFEST_FILE}; its files are not verified (releases built before #39)`)
        }

        let tier2 = 'none (results will be street level)'
        try {
          const { shards } = readRelease(dir)
          tier2 = shards.map(s => `${s.name}: ${s.manifest?.addresses ?? '?'} addresses`).join(', ')
        }
        catch (error) {
          log.warn(`Tier 2: ${error instanceof Error ? error.message : String(error)}`)
        }

        // Stream each shard once: Typesense validates while importing (dropping
        // the release on failure); the memory engine validates by streaming once.
        const index = createStreetIndex(config.mapshq.engine)
        let documents = 0
        if (index instanceof MemoryStreetIndex) {
          for await (const _ of streamStreetDocuments(dir)) documents++ // eslint-disable-line no-unused-vars
          if (!documents)
            throw new Error(`${dir} has no Tier 1 documents (streets-<shard>.jsonl[.zst])`)
        }
        else {
          const loaded = await loadRelease(index, options.release, dir)
          documents = loaded.documents
        }
        await activateRelease(options.release, dir)
        log.success(`Release ${options.release} is active: ${documents} streets; Tier 2 ${tier2}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
