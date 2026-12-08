import { createApiKey } from '@stacksjs/auth'
import { route } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { streetIndex } from '../../app/Search/engine'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../app/Search/runtime'
import { featureProject } from './keys'
import { activateSampleRelease } from './release'
import { sampleDocuments } from './sample'

/**
 * MapsHQ's live `/v1` router for client contract tests: ts-maps' providers
 * (#52) and the Stacks `mapshq` geocoding driver (#195) are driven against it
 * through `routerFetch`, with the sample release active and a Tier 2 store
 * that knows one rooftop address, 1600 Pennsylvania Avenue NW.
 */

/** Direct fetch adapter into MapsHQ's live Stacks router. */
export const routerFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const req = input instanceof Request ? input : new Request(String(input), init)
  return route.handleRequest(req)
}) as typeof fetch

export interface ContractApp {
  /** A secret key of the feature project with every scope. */
  apiKey: string
  /** Put back the release and the address store the app had. */
  restore: () => Promise<void>
}

export async function bootContractApp(release: string, keyName: string): Promise<ContractApp> {
  await refreshDatabase()
  const index = streetIndex()
  if (!(index instanceof MemoryStreetIndex))
    throw new Error('feature tests run on the memory engine')
  const restoreRelease = await activateSampleRelease(index, release)
  const pennsylvania = sampleDocuments().find(d => d.name.includes('pennsylvania'))
  setAddressStore({
    lookupStreets: async ids => ({
      status: 'ok' as const,
      release,
      streets: ids.map(ref => ({
        id: String(ref.id),
        found: pennsylvania ? String(ref.id) === pennsylvania.id : false,
        addresses: 1,
        match: pennsylvania && String(ref.id) === pennsylvania.id && ref.houseNumber === '1600'
          ? {
              exact: [{
                number: 1600,
                suffix: '',
                houseNumber: '1600',
                latE6: 38897676,
                lngE6: -77036530,
                placement: 'rooftop' as const,
                sourceId: 0,
                source: 'us-nad',
                postcode: '20500',
                isAddress: true,
              }],
              sameNumber: [],
            }
          : { exact: [], sameNumber: [] },
      })),
    }),
  }, { id: release, sources: new Set(['us-nad']) })

  const project = await featureProject()
  const apiKey = (await createApiKey({
    owner: { type: 'Project', id: project.projectId },
    name: keyName,
    kind: 'secret',
    scopes: ['geocode', 'verify', 'batch', 'tiles', 'usage:read'],
  })).plaintext

  // Boot Stacks's route registry before `route.handleRequest` is driven directly.
  await http.get('/v1/attribution')

  return {
    apiKey,
    restore: async () => {
      await restoreRelease()
      setAddressStore(null, null)
    },
  }
}
