// import { route } from '@stacksjs/router'

/**
 * This file is the entry point for your application's API routes.
 * The routes defined here are automatically registered. Last but
 * not least, you may also create any other `routes/*.ts` files.
 *
 * Every route in this file is mounted under `/api`. The prefix comes from
 * the `'api'` key in `app/Routes.ts` and lines up with the path the dev
 * proxy forwards (`/api/*`), so `route.get('/hello', ...)` below answers
 * `GET /api/hello`. Paths at the document root belong in a route file
 * whose registry entry sets `prefix: ''`.
 *
 * Framework routes (auth, dashboard, commerce, CMS, etc.) are loaded
 * automatically from storage/framework/defaults/routes/dashboard.ts.
 * You do NOT need to define them here — only add your own custom routes.
 *
 * @see https://docs.stacksjs.com/routing
 */


// `/coming-soon` is served as an STX view from
// `storage/framework/defaults/resources/views/coming-soon.stx`. The
// view auto-resolves through stx-serve, so no route registration is
// needed here. To activate the holding page across the whole app:
//
//   ./buddy coming-soon [--secret=my-magic-token]
//
// Launch the site with `./buddy launch`. Maintenance mode (503 page,
// distinct cookie + state file) is the separate `./buddy down` /
// `./buddy up` pair.

import { route } from '@stacksjs/router'

// Projects of the current team (#69). Each action scopes by the requester's
// team, so another team's project answers 404. `terms` holds the dashboard
// until the team has accepted the terms in force (#87).
route.group({ prefix: '/projects', middleware: ['auth', 'team', 'terms'] }, () => {
  route.post('/', 'Actions/Project/CreateProjectAction')
  route.patch('/{project}', 'Actions/Project/UpdateProjectAction')
  route.post('/{project}/archive', 'Actions/Project/ArchiveProjectAction')
  route.post('/{project}/restore', 'Actions/Project/RestoreProjectAction')

  // API keys of a project (#70).
  route.get('/{project}/keys', 'Actions/ApiKey/ListApiKeysAction')
  route.post('/{project}/keys', 'Actions/ApiKey/CreateApiKeyAction')
  route.patch('/{project}/keys/{key}', 'Actions/ApiKey/UpdateApiKeyAction')
  route.post('/{project}/keys/{key}/rotate', 'Actions/ApiKey/RotateApiKeyAction')
  route.post('/{project}/keys/{key}/revoke', 'Actions/ApiKey/RevokeApiKeyAction')
})

// Terms of service acceptance for the current team (#87). Not behind `terms`,
// or a team that must accept could never reach the endpoint that accepts.
route.group({ prefix: '/legal/terms', middleware: ['auth', 'team'] }, () => {
  route.get('/', 'Actions/Legal/TermsStatusAction')
  route.post('/accept', 'Actions/Legal/AcceptTermsAction')
})
