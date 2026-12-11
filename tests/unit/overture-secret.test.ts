import { describe, expect, it } from 'bun:test'
import { OVERTURE_SECRET } from '../../app/Data/duckdb'

describe('reading Overture with DuckDB', () => {
  it('stays anonymous when the process holds an AWS key of its own (#38)', () => {
    // Without empty credentials DuckDB signs with AWS_ACCESS_KEY_ID, and the
    // public bucket refuses a key from another account with a 403.
    expect(OVERTURE_SECRET).toContain(`KEY_ID ''`)
    expect(OVERTURE_SECRET).toContain(`SECRET ''`)
    expect(OVERTURE_SECRET).toContain(`SCOPE 's3://overturemaps-us-west-2'`)
    expect(OVERTURE_SECRET).toContain(`REGION 'us-west-2'`)
  })
})
