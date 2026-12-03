import { describe, expect, it } from 'bun:test'
import { DEFAULT_SAMPLE_BBOX, extractSql, parseBbox } from '../../app/Commands/MapsSample'

describe('maps:sample (#15)', () => {
  it('parses a bbox and refuses a malformed or inverted one', () => {
    expect(parseBbox('2.29,48.86,2.33,48.88')).toEqual([2.29, 48.86, 2.33, 48.88])
    expect(() => parseBbox('2.29,48.86,2.33')).toThrow(/west,south,east,north/)
    expect(() => parseBbox('2.33,48.86,2.29,48.88')).toThrow()
    expect(() => parseBbox('a,b,c,d')).toThrow()
  })

  it('cuts one country inside the box, filtering on the columns Parquet statistics prune by', () => {
    const sql = extractSql('s3://bucket/release/x/*', 'FR', DEFAULT_SAMPLE_BBOX, '/tmp/out.parquet')
    expect(sql).toContain('WHERE country = \'FR\'')
    expect(sql).toContain(`bbox.xmin BETWEEN ${DEFAULT_SAMPLE_BBOX[0]} AND ${DEFAULT_SAMPLE_BBOX[2]}`)
    expect(sql).toContain(`bbox.ymin BETWEEN ${DEFAULT_SAMPLE_BBOX[1]} AND ${DEFAULT_SAMPLE_BBOX[3]}`)
    expect(sql).toContain('TO \'/tmp/out.parquet\'')
  })

  it('carries the release metadata staging reads the schema version from', () => {
    expect(extractSql('in', 'FR', DEFAULT_SAMPLE_BBOX, 'o', { schema_versions: '{"overture-schema":"2.1"}' }))
      .toContain('KV_METADATA {schema_versions: \'{"overture-schema":"2.1"}\'}')
    expect(extractSql('in', 'FR', DEFAULT_SAMPLE_BBOX, 'o')).not.toContain('KV_METADATA')
  })

  it('quotes the paths it is given', () => {
    expect(extractSql('it\'s/*', 'FR', DEFAULT_SAMPLE_BBOX, 'o')).toContain('read_parquet(\'it\'\'s/*\'')
  })
})
