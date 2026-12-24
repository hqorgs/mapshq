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

import { config } from '@stacksjs/config'
import { route } from '@stacksjs/router'
import { healthResponse, monitoringRegions, searchProbe } from '../app/Health/monitoring'
import { teamCan } from '../app/Support/team-permissions'

// Projects of the current team (#69). Each action scopes by the requester's
// team, so another team's project answers 404. `terms` holds the dashboard
// until the team has accepted the terms in force (#87). What each role may do
// is config/mapshq.ts `teamPermissions` (#84): a viewer lists keys, a member
// also creates and rotates them, only owners and billing members touch the plan.
// `twoFactor` sends a member without a second factor to enrol first when the
// team requires one (#72).
route.group({ prefix: '/projects', middleware: ['auth', 'team', 'terms', 'twoFactor'] }, () => {
  route.get('/', 'Actions/Project/ListProjectsAction').middleware(teamCan('keys.view'))
  route.post('/', 'Actions/Project/CreateProjectAction').middleware(teamCan('projects.manage'))
  route.patch('/{project}', 'Actions/Project/UpdateProjectAction').middleware(teamCan('projects.manage'))
  route.post('/{project}/archive', 'Actions/Project/ArchiveProjectAction').middleware(teamCan('projects.manage'))
  route.post('/{project}/restore', 'Actions/Project/RestoreProjectAction').middleware(teamCan('projects.manage'))

  // API keys of a project (#70). Creating and rotating issue a new key, so they
  // need a verified email address (#71); changing and revoking do not.
  route.get('/{project}/keys', 'Actions/ApiKey/ListApiKeysAction').middleware(teamCan('keys.view'))
  route.post('/{project}/keys', 'Actions/ApiKey/CreateApiKeyAction').middleware(['verified', teamCan('keys.manage')])
  route.patch('/{project}/keys/{key}', 'Actions/ApiKey/UpdateApiKeyAction').middleware(teamCan('keys.manage'))
  route.post('/{project}/keys/{key}/rotate', 'Actions/ApiKey/RotateApiKeyAction').middleware(['verified', teamCan('keys.manage')])
  route.post('/{project}/keys/{key}/revoke', 'Actions/ApiKey/RevokeApiKeyAction').middleware(teamCan('keys.manage'))
})

// Terms of service acceptance for the current team (#87). Not behind `terms`,
// or a team that must accept could never reach the endpoint that accepts.
// Accepting binds the team, so only its owners and admins do.
route.group({ prefix: '/legal/terms', middleware: ['auth', 'team'] }, () => {
  route.get('/', 'Actions/Legal/TermsStatusAction')
  route.post('/accept', 'Actions/Legal/AcceptTermsAction').middleware(teamCan('terms.accept'))
})

// The signed-in member's current team, role, permissions and other teams
// (#125): what every dashboard page reads to show only the controls the role
// holds. Every member may read it and the team's settings; owners and admins
// change the settings (default project, early usage warnings).
route.get('/team', 'Actions/Team/TeamContextAction').middleware(['auth', 'team'])
route.get('/team/settings', 'Actions/Team/TeamSettingsAction').middleware(['auth', 'team', 'twoFactor'])
route.patch('/team/settings', 'Actions/Team/UpdateTeamSettingsAction').middleware(['auth', 'team', 'twoFactor', teamCan('members.manage')])
// All of the team's data as JSON (#112, app/Support/team-export.ts). It reads every table the team touches,
// so each person gets five an hour. `throttle` runs after `auth`; `.rateLimit()` runs before it and would let
// signed-out requests, StatusHQ's route checks included, use up the hour for a whole address (#106).
route.get('/team/export', 'Actions/Team/ExportTeamDataAction').middleware(['auth', 'team', 'twoFactor', teamCan('data.export'), 'throttle:5,1h'])

// The framework's people routes for a team (storage/framework/defaults/routes/dashboard.ts),
// registered here first so they also pass the team two-factor requirement (#125): a
// member without a second factor cannot list, invite, change or remove people, rename,
// delete or hand the team over, while the team in `{id}` requires one. Same actions and
// rate limits as the framework's; first registration wins. Switching to and leaving a
// team stay open.
route.patch('/teams/{id}', 'Actions/Teams/UpdateTeamAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(20, 'minute')
route.delete('/teams/{id}', 'Actions/Teams/DeleteTeamAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(5, 'minute')
route.get('/teams/{id}/people', 'Actions/Teams/TeamPeopleAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(60, 'minute')
route.post('/teams/{id}/invitations', 'Actions/Teams/InviteTeamMemberAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(20, 'minute')
route.post('/teams/{id}/invitations/{invitationId}/resend', 'Actions/Teams/ResendTeamInvitationAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(10, 'minute')
route.delete('/teams/{id}/invitations/{invitationId}', 'Actions/Teams/RevokeTeamInvitationAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(30, 'minute')
route.patch('/teams/{id}/members/{memberId}', 'Actions/Teams/UpdateTeamMemberAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(30, 'minute')
route.delete('/teams/{id}/members/{memberId}', 'Actions/Teams/RemoveTeamMemberAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(30, 'minute')
route.post('/teams/{id}/transfer-ownership', 'Actions/Teams/TransferTeamOwnershipAction').middleware(['auth', 'twoFactor:pathTeam']).rateLimit(5, 'minute')

// Which team emails the signed-in person receives (#125), in every team.
route.get('/account/notifications', 'Actions/Account/NotificationSettingsAction').middleware(['auth'])
route.put('/account/notifications', 'Actions/Account/UpdateNotificationSettingsAction').middleware(['auth'])

// The current team's security settings (#72): whether every member must use a
// second factor. Owners and admins, like the members they apply to.
route.get('/team/security', 'Actions/Team/TeamSecurityAction').middleware(['auth', 'team'])
route.patch('/team/security', 'Actions/Team/UpdateTeamSecurityAction').middleware(['auth', 'team', 'twoFactor', teamCan('members.manage')])

// The current team's audit log (#85): owners and admins only. Entries are
// appended by the application and pruned by PruneAuditLogJob; nothing edits one.
route.get('/audit-log', 'Actions/Audit/ListAuditLogAction').middleware(['auth', 'team', 'twoFactor', teamCan('audit.view')])
// The same entries as CSV, and the people who appear in them (#125).
route.get('/audit-log/export', 'Actions/Audit/ExportAuditLogAction').middleware(['auth', 'team', 'twoFactor', teamCan('audit.view')]).rateLimit(10, 'minute')
route.get('/audit-log/actors', 'Actions/Audit/AuditActorsAction').middleware(['auth', 'team', 'twoFactor', teamCan('audit.view')])

// The team's batch geocoding jobs (#142, #143), with the webhook deliveries
// each one caused. Jobs are submitted with a secret key on POST /v1/batch.
route.get('/batches', 'Actions/Batch/ListBatchesAction').middleware(['auth', 'team', 'terms', 'twoFactor', teamCan('keys.view')])
route.get('/batches/{id}/results', 'Actions/Batch/DownloadBatchResultsAction').middleware(['auth', 'team', 'terms', 'twoFactor', teamCan('batches.download')])

// Custom map styles & style editor (#169).
route.group({ prefix: '/styles', middleware: ['auth', 'team', 'terms', 'twoFactor', teamCan('keys.manage')] }, () => {
  route.get('/', 'Actions/Styles/ListCustomStylesAction')
  route.post('/', 'Actions/Styles/CreateCustomStyleAction')
  route.patch('/{id}', 'Actions/Styles/UpdateCustomStyleAction')
  route.post('/{id}/publish', 'Actions/Styles/PublishCustomStyleAction')
  route.post('/{id}/restore', 'Actions/Styles/RestoreStyleVersionAction')
  route.delete('/{id}', 'Actions/Styles/DeleteCustomStyleAction')
})

// Customer webhooks (#86): the team's endpoints, their signing secrets, test
// events and delivery logs. Another team's endpoint is a 404.
route.group({ prefix: '/webhooks', middleware: ['auth', 'team', 'terms', 'twoFactor', teamCan('webhooks.manage')] }, () => {
  route.get('/', 'Actions/Webhook/ListWebhookEndpointsAction')
  route.post('/', 'Actions/Webhook/CreateWebhookEndpointAction')
  route.get('/events', 'Actions/Webhook/ListWebhookEventsAction')
  route.patch('/{endpoint}', 'Actions/Webhook/UpdateWebhookEndpointAction')
  route.delete('/{endpoint}', 'Actions/Webhook/DeleteWebhookEndpointAction')
  route.post('/{endpoint}/rotate-secret', 'Actions/Webhook/RotateWebhookSecretAction')
  route.post('/{endpoint}/test', 'Actions/Webhook/SendTestWebhookAction').middleware('throttle:30,1')
  route.get('/{endpoint}/deliveries', 'Actions/Webhook/ListWebhookDeliveriesAction')
  route.post('/{endpoint}/deliveries/{delivery}/redeliver', 'Actions/Webhook/RedeliverWebhookAction').middleware('throttle:30,1')
})

// Private per-project address overlays (#153): dashboard management routes.
route.group({ prefix: '/overlays', middleware: ['auth', 'team', 'terms', 'twoFactor', teamCan('keys.manage')] }, () => {
  route.get('/', 'Actions/Overlay/ListOverlaysAction')
  route.post('/', 'Actions/Overlay/CreateOverlayAction')
  route.post('/import', 'Actions/Overlay/ImportOverlaysAction')
  route.patch('/{id}', 'Actions/Overlay/UpdateOverlayAction')
  route.delete('/{id}', 'Actions/Overlay/DeleteOverlayAction')
})

// The current team's plan (#77): owners and billing members only. Checkout
// and plan changes accept an Idempotency-Key header. Stripe's webhook, which
// writes what these start, is the framework's POST /webhooks/payments (#78).
route.group({ prefix: '/billing', middleware: ['auth', 'verified', 'twoFactor', teamCan('billing.manage'), 'terms'] }, () => {
  route.get('/', 'Actions/Billing/BillingStatusAction')
  route.post('/checkout', 'Actions/Billing/StartCheckoutAction')
  route.get('/plan/preview', 'Actions/Billing/PreviewPlanChangeAction')
  route.post('/plan', 'Actions/Billing/ChangePlanAction')
  route.post('/cancel', 'Actions/Billing/CancelSubscriptionAction')
  route.post('/resume', 'Actions/Billing/ResumeSubscriptionAction')
  route.post('/portal', 'Actions/Billing/OpenBillingPortalAction')
  route.get('/invoices', 'Actions/Billing/ListInvoicesAction')
  route.get('/invoices/upcoming', 'Actions/Billing/UpcomingInvoiceAction')
  route.get('/account', 'Actions/Billing/BillingAccountAction')
  route.put('/details', 'Actions/Billing/UpdateBillingDetailsAction')
  // The billing details form's address lookup (#123): MapsHQ's own suggest, never metered.
  route.get('/address/suggest', 'Actions/Billing/SuggestBillingAddressAction').rateLimit(60, 'minute')
})

// The current team's usage this month (#121, #123): GET /v1/usage for the
// dashboard, signed in rather than keyed. Every role may see it.
route.get('/usage', 'Actions/Usage/TeamUsageAction').middleware(['auth', 'team', 'twoFactor', teamCan('usage.view')])
// Its requests over a range (#121): error rate, median latency, status and country.
route.get('/usage/requests', 'Actions/Usage/TeamRequestStatsAction').middleware(['auth', 'team', 'twoFactor', teamCan('usage.view')]).rateLimit(60, 'minute')
// The units each key spent over a range (#121): the usage page's "by key" table.
route.get('/usage/keys', 'Actions/Usage/TeamKeyUsageAction').middleware(['auth', 'team', 'twoFactor', teamCan('usage.view')]).rateLimit(60, 'minute')

// The dashboard playground (#124): the `/v1` actions, run for a key of the
// current team that the member chose by id (app/Middleware/PlaygroundKey.ts),
// so the browser never holds a key. Metered like `/v1` and labelled
// `playground` in usage; each member spends their own request budget
// (`throttle:playground`), never the key's, so trying queries cannot slow
// an integration. No enumeration watch for the same reason.
route.group({ prefix: '/playground', middleware: ['auth', 'team', 'terms', 'twoFactor', teamCan('playground.use'), 'throttle:playground'] }, () => {
  route.get('/map', 'Actions/Playground/PlaygroundMapAction')
  route.get('/suggest', 'Actions/Geocode/SuggestAction').middleware(['playgroundKey:geocode', 'meter:geocode_requests,suggest'])
  route.get('/search', 'Actions/Geocode/SearchAction').middleware(['playgroundKey:geocode', 'meter:geocode_requests'])
  route.get('/reverse', 'Actions/Geocode/ReverseAction').middleware(['playgroundKey:geocode', 'meter:reverse_requests'])
  route.get('/retrieve/{id}', 'Actions/Geocode/RetrieveAction').middleware(['playgroundKey:geocode', 'meter:geocode_requests,retrieve'])
  route.post('/verify', 'Actions/Geocode/VerifyAction').middleware(['playgroundKey:verify', 'meter:verify_requests']).maxBodySize(config.mapshq.verify.maxBodyBytes)
})

// The public coverage report (#128): what the coverage pages show, for anyone
// and any origin, regenerated from the live release (app/Coverage/report.ts).
route.get('/coverage.json', 'Actions/Coverage/ListCoverageAction').middleware('throttle:60,1')
route.get('/coverage.schema.json', 'Actions/Coverage/CoverageSchemaAction')
route.get('/coverage-qa.schema.json', 'Actions/Coverage/CoverageQaSchemaAction')
route.get('/coverage.geojson', 'Actions/Coverage/CoverageMapAction').middleware('throttle:60,1')
route.get('/coverage/{country}', 'Actions/Coverage/ShowCountryCoverageAction').middleware('throttle:60,1')

// The service status (#106): StatusHQ's monitors folded into one state, for
// the dashboard's badge. Public, and read from StatusHQ once a minute at most.
route.get('/status', 'Actions/Status/GetStatusAction').middleware('throttle:60,1')

// Synthetic checks StatusHQ polls (#107, app/Health/monitoring.ts): each
// answers 200 when what it checks is right and 503 when not, since a check
// is judged by its status. One search route per region in
// config/mapshq.ts `monitoring.queries`, so North American and European
// probes report as separate series.
route.get('/health/data', 'Actions/Health/DataHealthAction').middleware('throttle:60,1').monitor({ expect: [200] })
route.get('/health/tiles', 'Actions/Health/TileHealthAction').middleware('throttle:60,1').monitor({ expect: [200] })
route.get('/health/backup', 'Actions/Health/BackupHealthAction').middleware('throttle:60,1').monitor({ expect: [200] })
for (const region of monitoringRegions())
  route.get(`/health/search/${region}`, async () => healthResponse(await searchProbe(region))).middleware('throttle:60,1').monitor({ expect: [200] })

// The public changelog's feed (#129), on the site's origin through the
// `/changelog/feed.xml` rewrite in config/server.ts.
route.get('/changelog/feed.xml', 'Actions/Changelog/ChangelogFeedAction').middleware('throttle:60,1')

// The admin area's data pipeline (#126): staff only. Build actions need a reason and are audited.
route.group({ prefix: '/admin', middleware: ['auth', 'can:access-admin'] }, () => {
  route.get('/builds', 'Actions/Admin/ListBuildsAction')
  route.post('/builds', 'Actions/Admin/StartBuildAction')
  route.get('/builds/{id}', 'Actions/Admin/ShowBuildAction')
  route.post('/builds/{build}/resume', 'Actions/Admin/ResumeBuildAction')
  route.post('/builds/{build}/cancel', 'Actions/Admin/CancelBuildAction')
  route.get('/sources', 'Actions/Admin/ListSourcesAction')
  route.get('/sources/{id}', 'Actions/Admin/ShowSourceAction')
  route.get('/coverage', 'Actions/Admin/AdminCoverageAction')
  route.get('/release', 'Actions/Admin/LiveReleaseAction')
  route.post('/release/rollback', 'Actions/Admin/RollbackReleaseAction')
  // Address corrections moderation queue (#152).
  route.get('/corrections', 'Actions/Admin/ListCorrectionsAction')
  route.post('/corrections/{id}/review', 'Actions/Admin/ReviewCorrectionAction')
  // Customers and support (#127).
  route.get('/attention', 'Actions/Admin/Customers/AttentionAction')
  route.get('/customers', 'Actions/Admin/Customers/SearchCustomersAction')
  route.get('/customers/{id}', 'Actions/Admin/Customers/ShowCustomerAction')
  route.get('/customers/{id}/usage', 'Actions/Admin/Customers/CustomerUsageAction')
  route.post('/customers/{id}/grants', 'Actions/Admin/Customers/GrantQuotaAction')
  route.post('/customers/{id}/grants/{grant}/revoke', 'Actions/Admin/Customers/RevokeGrantAction')
  route.post('/customers/{id}/suspend', 'Actions/Admin/Customers/SuspendCustomerAction')
  route.post('/customers/{id}/unsuspend', 'Actions/Admin/Customers/UnsuspendCustomerAction')
  route.post('/customers/{id}/trial', 'Actions/Admin/Customers/ExtendTrialAction')
  route.post('/customers/{id}/keys/{key}/revoke', 'Actions/Admin/Customers/RevokeCustomerKeyAction')
  // Feature flags (#127).
  route.get('/flags', 'Actions/Admin/Flags/ListFlagsAction')
  route.post('/flags/{flag}/teams/{id}', 'Actions/Admin/Flags/DecideTeamFlagAction')
  route.post('/flags/{flag}/teams/{id}/reset', 'Actions/Admin/Flags/ResetTeamFlagAction')
  route.post('/flags/{flag}/rollout', 'Actions/Admin/Flags/SetRolloutAction')
  route.post('/flags/{flag}/rollout/clear', 'Actions/Admin/Flags/ClearRolloutAction')
  // Abuse review (#127, after #67).
  route.get('/abuse', 'Actions/Admin/Abuse/AbuseQueueAction')
  route.post('/abuse/keys/{key}/reinstate', 'Actions/Admin/Abuse/ReinstateKeyAction')
  route.post('/abuse/keys/{key}/unthrottle', 'Actions/Admin/Abuse/LiftThrottleAction')
  // Dedicated customer instances (#198) and tile freshness checks (#170).
  route.get('/tile-health', 'Actions/Admin/TileHealthAction')
  route.get('/dogfood', 'Actions/Admin/DogfoodAction')
  route.get('/instances', 'Actions/Admin/DedicatedInstancesAction')
  route.post('/instances', 'Actions/Admin/DedicatedInstancesAction')
  route.delete('/instances/{id}', 'Actions/Admin/DedicatedInstancesAction')
})

// Customer monthly spend caps, custom usage alerts (#202), and SLA history (#197).
route.group({ prefix: '/billing/spend-cap', middleware: ['auth', 'team', 'terms', 'twoFactor'] }, () => {
  route.get('/', 'Actions/Billing/SpendCapAction').middleware(teamCan('billing.manage'))
  route.patch('/', 'Actions/Billing/SpendCapAction').middleware(teamCan('billing.manage'))
})
route.get('/billing/sla', 'Actions/Billing/SlaHistoryAction').middleware(['auth', 'team', 'terms', 'twoFactor'])

// Enterprise SSO (SAML 2.0 & OIDC, #196).
route.group({ prefix: '/sso' }, () => {
  route.get('/check', 'Actions/Auth/SsoAction')
  route.get('/{id}/metadata.xml', 'Actions/Auth/SsoAction')
  route.post('/{id}/acs', 'Actions/Auth/SsoAction').skipCsrf()
  route.post('/{id}/oidc/callback', 'Actions/Auth/SsoAction').skipCsrf()
})
route.group({ prefix: '/sso', middleware: ['auth', 'team', 'terms'] }, () => {
  route.get('/connections', 'Actions/Auth/SsoAction').middleware(teamCan('members.manage'))
  route.post('/connections', 'Actions/Auth/SsoAction').middleware(teamCan('members.manage'))
  route.delete('/connections/{id}', 'Actions/Auth/SsoAction').middleware(teamCan('members.manage'))
  route.post('/{id}/verify-domain', 'Actions/Auth/SsoAction').middleware(teamCan('members.manage'))
})

// Browser error reporting intake (#101): filters noise, scrubs secrets, forwards to BugHQ via report().
route.post('/client-errors', 'Actions/ClientErrorReportAction').maxBodySize(16 * 1024).skipCsrf()

// HQ.support signed customer identity (#108).
route.get('/support/identity', 'Actions/Support/SignIdentityAction').middleware(['auth', 'team', 'terms'])

// Companion mobile app push device tokens (#137).
// The companion app's Alerts screen (#137): the signed-in user's quota and incident alerts.
route.group({ prefix: '/alerts', middleware: ['auth'] }, () => {
  route.get('/', 'Actions/Alerts/ListAlertsAction')
  route.post('/{id}/read', 'Actions/Alerts/MarkAlertReadAction')
})

// Where the native apps get the CSRF token a sign-in needs (#132): they have
// no page to have set the cookie. A signed-in request needs none, since it
// carries the bearer token and no cookies.
route.get('/csrf-token', 'Actions/Auth/CsrfTokenAction').rateLimit(30, 'minute')

route.group({ prefix: '/devices', middleware: ['auth', 'team', 'terms'] }, () => {
  route.get('/', 'Actions/Device/RegisterDeviceAction')
  route.post('/', 'Actions/Device/RegisterDeviceAction')
  route.delete('/{id}', 'Actions/Device/RegisterDeviceAction')
})

// Public Theme Gallery: browse built-in, Snazzy Maps, and community themes,
// submit custom palettes or Snazzy Maps JSON, and upvote favourite themes.
route.group({ prefix: '/themes' }, () => {
  route.get('/', 'Actions/Themes/ListThemesAction').middleware('throttle:120,1')
  route.get('/{slug}', 'Actions/Themes/ShowThemeAction').middleware('throttle:120,1')
  route.post('/', 'Actions/Themes/SubmitThemeAction').middleware(['auth']).rateLimit(10, 'hour')
  route.patch('/{slug}', 'Actions/Themes/UpdateThemeAction').middleware(['auth']).rateLimit(30, 'minute')
  route.post('/{slug}/vote', 'Actions/Themes/VoteThemeAction').middleware(['auth']).rateLimit(60, 'minute')
  route.delete('/{slug}', 'Actions/Themes/DeleteThemeAction').middleware(['auth']).rateLimit(30, 'minute')
})

// Regional replica key/entitlement cache push invalidation (#99).
route.post('/internal/replica/invalidate', 'Actions/Internal/ReplicaInvalidateAction').skipCsrf()
// Publishing one release to every box (#99): the primary prepares, then switches, each replica.
// Never probed: they answer only to the replica secret.
route.post('/internal/release/prepare', 'Actions/Internal/PrepareReleaseAction').skipCsrf().monitor(false)
route.get('/internal/release/prepare', 'Actions/Internal/ReleasePrepareStatusAction').monitor(false)
route.post('/internal/release/switch', 'Actions/Internal/SwitchReleaseAction').skipCsrf().monitor(false)
route.post('/internal/release/rollback', 'Actions/Internal/RollbackReleaseAction').skipCsrf().monitor(false)

// Customer email previews (#105): answer only in local development, 404 everywhere else.
route.get('/dev/emails', 'Actions/Dev/EmailPreviewIndexAction').monitor(false)
route.get('/dev/emails/{name}', 'Actions/Dev/EmailPreviewAction').monitor(false)

// StatusHQ incidents, pushed to the companion app (#137): its webhook channel, a bearer secret.
route.post('/webhooks/statushq', 'Actions/Status/StatusHqWebhookAction').skipCsrf()

// CloudWatch alarms and AWS budgets, from the mapshq-production-alarms SNS
// topic (#96). SNS signs every message; the action verifies it, so no CSRF.
route.post('/ops/alarms', 'Actions/Ops/AlarmNotificationAction').maxBodySize(64 * 1024).rateLimit(120, 'minute').skipCsrf()
