import type { StagedAddressRow } from '../Search/tier2/build'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { duckdbRows } from '../Data/duckdb'
import { readPostcodeUnits } from '../Data/Postcodes'
import { buildAddressStore, groupStagedRows, stagedRowsSql } from '../Search/tier2/build'

/**
 * Builds one Tier 2 address store, `addr-<shard>.sqlite`, from a staging
 * Parquet of conflated addresses keyed by street id (#35). The format is in
 * docs/data/tier2-format.md; the build writes its manifest next to the file.
 */
export default new Job({
  name: 'BuildAddressStoreJob',
  description: 'Build the Tier 2 house-number store for one shard',
  queue: 'builds',
  tries: 1,
  timeout: 4 * 60 * 60,

  /** `postcodes`: the country's `units.ndjson` from BuildPostcodesJob (#30), for the store's `postcode` table; `ranges`: its joined address ranges (#28). */
  async handle(payload: { input: string, outDir: string, shard: string, release?: string, verify?: boolean, postcodes?: string, ranges?: string }) {
    const started = performance.now()
    const rows = duckdbRows<StagedAddressRow>(stagedRowsSql(payload.input, payload.ranges))
    const { manifest, path } = await buildAddressStore(groupStagedRows(rows), {
      outDir: payload.outDir,
      shard: payload.shard,
      release: payload.release,
      verify: payload.verify ?? true,
      collectSizes: false,
      ...(payload.postcodes ? { postcodes: readPostcodeUnits(payload.postcodes) } : {}),
      onProgress: (streets, addresses) => log.info(`[job] BuildAddressStoreJob ${payload.shard}: ${streets.toLocaleString()} streets, ${addresses.toLocaleString()} addresses`),
    })
    const seconds = ((performance.now() - started) / 1000).toFixed(0)
    log.info(`[job] BuildAddressStoreJob wrote ${path}: ${manifest.streets} streets, ${manifest.addresses} addresses, ${manifest.postcodes} postcodes, ${(manifest.bytes / manifest.addresses).toFixed(2)} bytes per address, quick_check ${manifest.quickCheck} in ${manifest.quickCheckMs} ms, ${seconds} s`)
  },
})
