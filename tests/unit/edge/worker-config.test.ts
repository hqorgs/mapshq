import { describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'

/**
 * The API edge Worker is declared in config/cloud.ts only once the deploy
 * token may edit Workers routes and KV (#62, MAPS_EDGE_WORKER), with the
 * routes ADR 0011 names and the namespace app/Edge/keyStore.ts publishes to.
 */
async function cloudWith(flag: string | undefined): Promise<Record<string, any>> {
  const saved = process.env.MAPS_EDGE_WORKER
  if (flag === undefined) delete process.env.MAPS_EDGE_WORKER
  else process.env.MAPS_EDGE_WORKER = flag
  try {
    const { tsCloud } = await import(`../../../config/cloud.ts?edge=${flag ?? 'unset'}`)
    return tsCloud.infrastructure as Record<string, any>
  }
  finally {
    if (saved === undefined) delete process.env.MAPS_EDGE_WORKER
    else process.env.MAPS_EDGE_WORKER = saved
  }
}

describe('the API edge Worker in config/cloud.ts (#62)', () => {
  it('is not declared until MAPS_EDGE_WORKER is set', async () => {
    expect((await cloudWith(undefined)).workers).toBeUndefined()
  })

  it('runs on the suggest and search routes, bound to the key store the app publishes', async () => {
    const workers = (await cloudWith('true')).workers
    expect(workers?.apiEdge).toEqual({
      name: 'mapshq-api-edge',
      entry: 'cloud/workers/api-edge.ts',
      bindings: { kvNamespaces: { MAPSHQ_API_KEYS: config.mapshq.edge.keys.namespace } },
      routes: ['api.mapshq.org/v1/suggest*', 'api.mapshq.org/v1/search*'],
    })
  })
})
