import { INGESTED_STATUSES } from '../Jobs/StageSourceJob'
import DataSource from '../Models/DataSource'
import SourceRelease from '../Models/SourceRelease'
import { TIGER_SOURCE_SLUG, tigerLayerDir } from './sources/tiger'

/**
 * The `tiger-us` release of a TIGER/Line vintage, recorded once: the address
 * ranges (#28) and the municipalities (#29) are both read from it. Refuses
 * while the source is not cleared for ingest.
 */
export async function tigerSourceRelease(vintage: string): Promise<number> {
  const source = DataSource.where('slug', TIGER_SOURCE_SLUG).first()
  if (!source)
    throw new Error(`No ${TIGER_SOURCE_SLUG} data source: run the DataSourceSeeder (#20)`)
  if (!(INGESTED_STATUSES as readonly string[]).includes(source.status as string))
    throw new Error(`${TIGER_SOURCE_SLUG} is ${source.status}, not cleared for ingest (database/data/coverage-matrix.json)`)
  const existing = SourceRelease.where('data_source_id', source.id).where('version', vintage).first()
  const release = existing ?? await SourceRelease.create({ dataSourceId: source.id, version: vintage, url: tigerLayerDir(vintage, 'ADDRFEAT').replace(/ADDRFEAT\/$/, ''), fetchedAt: new Date().toISOString() })
  return Number(release.id)
}
