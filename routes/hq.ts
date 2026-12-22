/**
 * MapsHQ as an HQ service (#109, #110): the connect and usage endpoints of
 * `@stacksjs/hq/service`, at the paths every HQ client calls.
 *
 *   POST /api/cli/connect                  -> { code, approveUrl, confirmCode }
 *   GET  /api/cli/connect/{code}           -> pending | approved + keys (once) | expired
 *   GET  /api/v1/usage       (read key)    -> [{ meter, used, limit, period, state, upgradeUrl }]
 *   GET  /api/cli/connect/{code}/describe  -> the app asking and the teams it can join (signed in)
 *   POST /api/cli/connect/{code}/approve   -> the approve page's action (signed in)
 *
 * `buddy hq:connect mapshq` drives the first two; the connected app's server
 * reads the third with its read key. Registered at the root in app/Routes.ts.
 */

import type { HqRequest } from '@stacksjs/hq/service'
import { route } from '@stacksjs/router'
import { hq } from '../app/Hq/service'

/** The router has already parsed the body, so hand the package what it read. */
function hqRequest(request: any): HqRequest {
  return {
    url: String(request.url),
    method: request.method,
    headers: request.headers,
    params: request.params,
    json: async () => request.jsonBody ?? {},
  }
}

// Anyone can ask for a code, and each is a row for ten minutes: ten a minute
// per address is far more than a CLI needs and bounds what a script can pile
// up. Called by a CLI, with no browser and no cookie, so there is nothing to forge.
route.post('/api/cli/connect', (request: any) => hq.startConnect(hqRequest(request))).rateLimit(10, 'minute').skipCsrf()

// A CLI polls about once a second while the person approves.
route.get('/api/cli/connect/{code}', (request: any) => hq.pollConnect(hqRequest(request), String(request.params?.code ?? ''))).rateLimit(120, 'minute')

route.get('/api/v1/usage', (request: any) => hq.usage(hqRequest(request))).rateLimit(60, 'minute').monitor({ expect: [401] })

route.get('/api/cli/connect/{code}/describe', 'Actions/Hq/DescribeConnectAction').middleware('auth').rateLimit(30, 'minute')

// Six confirmation characters at ten tries a minute per person cannot be
// guessed in the ten minutes a connect lives.
route.post('/api/cli/connect/{code}/approve', 'Actions/Hq/ApproveConnectAction').middleware('auth').rateLimit(10, 'minute')
