// import { route } from '@stacksjs/router'
import { registerBillingWebhooks } from '../app/Billing/webhooks'

// What MapsHQ does with Stripe's billing webhooks (#78), registered in the
// process that serves the framework's POST /webhooks/payments.
registerBillingWebhooks()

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
import { teamCan } from '../app/Support/team-permissions'

// Projects of the current team (#69). Each action scopes by the requester's
// team, so another team's project answers 404. `terms` holds the dashboard
// until the team has accepted the terms in force (#87). What each role may do
// is config/mapshq.ts `teamPermissions` (#84): a viewer lists keys, a member
// also creates and rotates them, only owners and billing members touch the plan.
// `twoFactor` sends a member without a second factor to enrol first when the
// team requires one (#72).
route.group({ prefix: '/projects', middleware: ['auth', 'team', 'terms', 'twoFactor'] }, () => {
  route.post('/', 'Actions/Project/CreateProjectAction').middleware(teamCan('projects.manage'))
  route.patch('/{project}', 'Actions/Project/UpdateProjectAction').middleware(teamCan('projects.manage'))
  route.post('/{project}/archive', 'Actions/Project/ArchiveProjectAction').middleware(teamCan('projects.manage'))
  route.post('/{project}/restore', 'Actions/Project/RestoreProjectAction').middleware(teamCan('projects.manage'))

  // API keys of a project (#70).
  route.get('/{project}/keys', 'Actions/ApiKey/ListApiKeysAction').middleware(teamCan('keys.view'))
  route.post('/{project}/keys', 'Actions/ApiKey/CreateApiKeyAction').middleware(teamCan('keys.manage'))
  route.patch('/{project}/keys/{key}', 'Actions/ApiKey/UpdateApiKeyAction').middleware(teamCan('keys.manage'))
  route.post('/{project}/keys/{key}/rotate', 'Actions/ApiKey/RotateApiKeyAction').middleware(teamCan('keys.manage'))
  route.post('/{project}/keys/{key}/revoke', 'Actions/ApiKey/RevokeApiKeyAction').middleware(teamCan('keys.manage'))
})

// Terms of service acceptance for the current team (#87). Not behind `terms`,
// or a team that must accept could never reach the endpoint that accepts.
// Accepting binds the team, so only its owners and admins do.
route.group({ prefix: '/legal/terms', middleware: ['auth', 'team'] }, () => {
  route.get('/', 'Actions/Legal/TermsStatusAction')
  route.post('/accept', 'Actions/Legal/AcceptTermsAction').middleware(teamCan('terms.accept'))
})

// The current team's security settings (#72): whether every member must use a
// second factor. Owners and admins, like the members they apply to.
route.get('/team/security', 'Actions/Team/TeamSecurityAction').middleware(['auth', 'team'])
route.patch('/team/security', 'Actions/Team/UpdateTeamSecurityAction').middleware(['auth', 'team', teamCan('members.manage')])

// The current team's audit log (#85): owners and admins only. Entries are
// appended by the application and pruned by PruneAuditLogJob; nothing edits one.
route.get('/audit-log', 'Actions/Audit/ListAuditLogAction').middleware(['auth', 'team', teamCan('audit.view')])

// Customer webhooks (#86): the team's endpoints, their signing secrets, test
// events and delivery logs. Another team's endpoint is a 404.
route.group({ prefix: '/webhooks', middleware: ['auth', 'team', 'terms', teamCan('webhooks.manage')] }, () => {
  route.get('/', 'Actions/Webhook/ListWebhookEndpointsAction')
  route.post('/', 'Actions/Webhook/CreateWebhookEndpointAction')
  route.get('/events', 'Actions/Webhook/ListWebhookEventsAction')
  route.patch('/{endpoint}', 'Actions/Webhook/UpdateWebhookEndpointAction')
  route.delete('/{endpoint}', 'Actions/Webhook/DeleteWebhookEndpointAction')
  route.post('/{endpoint}/rotate-secret', 'Actions/Webhook/RotateWebhookSecretAction')
  route.post('/{endpoint}/test', 'Actions/Webhook/SendTestWebhookAction')
  route.get('/{endpoint}/deliveries', 'Actions/Webhook/ListWebhookDeliveriesAction')
  route.post('/{endpoint}/deliveries/{delivery}/redeliver', 'Actions/Webhook/RedeliverWebhookAction')
})

// The current team's plan (#77): owners and billing members only. Checkout
// and plan changes accept an Idempotency-Key header. Stripe's webhook, which
// writes what these start, is the framework's POST /webhooks/payments (#78).
route.group({ prefix: '/billing', middleware: ['auth', 'verified', teamCan('billing.manage'), 'terms'] }, () => {
  route.get('/', 'Actions/Billing/BillingStatusAction')
  route.post('/checkout', 'Actions/Billing/StartCheckoutAction')
  route.post('/plan', 'Actions/Billing/ChangePlanAction')
  route.post('/cancel', 'Actions/Billing/CancelSubscriptionAction')
  route.post('/resume', 'Actions/Billing/ResumeSubscriptionAction')
  route.post('/portal', 'Actions/Billing/OpenBillingPortalAction')
  route.get('/invoices', 'Actions/Billing/ListInvoicesAction')
  route.get('/invoices/upcoming', 'Actions/Billing/UpcomingInvoiceAction')
})
