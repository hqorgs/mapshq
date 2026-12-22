import { defineEvents } from '@stacksjs/events'

declare module '@stacksjs/events' {
  interface AppEvents {
    /** A project's API key was replaced (#70); the old one works until `oldKeyValidUntil`. */
    /** A key was created (#70); mailed to the team's key managers (#105, #122). */
    'key:created': { teamId: number, projectId: number, project: string, key: string | null, name: string, kind: string, hint: string | null }
    /** A key's name, scopes or restrictions changed; `fields` names what changed (#105, #122). */
    'key:updated': { teamId: number, projectId: number, project: string, key: string | null, name: string, kind: string, hint: string | null, fields: string[] }
    'key:rotated': { teamId: number, projectId: number | undefined, project: string, previous: string | null, current: string | null, oldKeyValidUntil: string, name?: string, kind?: string, hint?: string, previousHint?: string }
    /** A project's API key was revoked (#70); it stops working within the key cache's TTL. */
    'key:revoked': { teamId: number, projectId: number | undefined, project: string, key: string | null, name: string, kind: string, hint?: string }
    /** An API key hit its per-second rate limit (debounced per minute per key). */
    'key:rate_limited': { teamId: number, project: string, key: string, name: string, kind: string, limit: number, windowSeconds: number, retryAfter: number, bucket: number }
    /** A team's billing meter crossed a notice threshold this period (#81); emailed once. */
    'usage:threshold_reached': { teamId: number, meter: 'sessions' | 'requests' | 'geocode_permanent', period: string, threshold: number, used: number, limit: number }
    /**
     * A team on a plan without overage used its whole monthly allowance of a
     * meter (#80, #81): further requests are refused until `resetAt`. Sent
     * once per meter per period, with the 100% usage notice.
     */
    'quota:exceeded': { teamId: number, meter: 'sessions' | 'requests' | 'geocode_permanent', period: string, used: number, limit: number, resetAt: string }
    /** A team's subscription was created or changed at Stripe (#78): plan, status or end. */
    'subscription:updated': { teamId: number, subscription: string, status: string, plan: 'free' | 'pro' | 'business' | null, previousStatus: string | null, previousPlan: 'free' | 'pro' | 'business' | null, endsAt: string | null }
    /** A team's renewal payment failed (#78); Stripe retries until `nextAttempt` is null. */
    'payment:failed': { teamId: number, subscription: string, invoiceId?: string | null, attempt: number, nextAttempt: string | null }
    /**
     * A batch geocoding job finished (#142, #143); its results are at
     * `resultUrl` until `expiresAt`. `notify` is what the job was told to send: an email
     * (app/Listeners/Batch/), a webhook (app/Listeners/Webhooks/), or neither.
     */
    'batch:completed': { teamId: number, projectId: number, apiKeyId: number, id: string, mode: 'search' | 'verify', rows: number, processed: number, matched: number, resultUrl: string, createdAt: string, finishedAt: string, expiresAt: string, notify: { email: boolean, webhook: boolean } }
    /** A batch geocoding job stopped for good (#142, #143); `refundedRows` rows it never ran went back to the allowance. */
    'batch:failed': { teamId: number, projectId: number, apiKeyId: number, id: string, mode: 'search' | 'verify', rows: number, processed: number, refundedRows: number, createdAt: string, finishedAt: string, notify: { email: boolean, webhook: boolean } }
    /**
     * A release became the one the API serves (#41, #129): `buddy maps:load`
     * or `maps:sample` wrote the release pointer. `previous` is the release it
     * replaced, null for the first. Not sent when the same release is loaded again.
     */
    'release:activated': { release: string, previous: string | null, dir: string, activatedAt: string }
    /** A tracked subject entered a geofence (#183). */
    'geofence:entered': { teamId: number, geofenceId: string, geofenceName: string, subject: string, lat: number, lng: number, timestamp: string, metadata: Record<string, unknown> }
    /** A tracked subject exited a geofence (#183). */
    'geofence:exited': { teamId: number, geofenceId: string, geofenceName: string, subject: string, lat: number, lng: number, timestamp: string, metadata: Record<string, unknown> }
  }
}

/**
 * **Events Configuration**
 *
 * This configuration defines all of your events. Because Stacks is fully-typed, you may
 * hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 *
 * Both halves of every entry are checked. The key must be an event that exists -
 * declare your own on `AppEvents` in `@stacksjs/events` - and each listener must
 * name a file under `app/Listeners/` or `app/Actions/`, or one of the framework
 * defaults behind them.
 */
export default defineEvents({
  // eventName: ['Listener1', 'Listener2'] -> listeners resolve from ./app/Listeners/*, then ./app/Actions/*
  // Also app/Listeners/Legal/RecordSignupTerms.ts (#87) and
  // app/Listeners/Projects/CreateDefaultProject.ts (#71), each declaring its own `listensTo`.
  // Product events for AnalyticsHQ (#103) come from app/Listeners/Analytics/.
  // Team membership emails (#105) listen to the framework's `team:*` events from app/Listeners/Teams/.
  'user:registered': ['SendWelcomeEmail'],
  // Customer webhooks (#86) listen to the events below from app/Listeners/Webhooks/,
  // and batch mail (#143) from app/Listeners/Batch/, each declaring its own `listensTo`.
  'key:created': [],
  'key:updated': [],
  'key:rotated': [],
  'key:revoked': [],
  'key:rate_limited': [],
  'usage:threshold_reached': [],
  'quota:exceeded': [],
  // Also app/Listeners/Replica/InvalidateReplicaTeam.ts: the regional replicas forget the team (#99).
  'subscription:updated': [],
  'payment:failed': [],
  'batch:completed': [],
  'batch:failed': [],
  // The public changelog's data-refresh entry (#129): app/Listeners/Changelog/RecordDataRefresh.ts.
  // The API edge cache's release and purge (#62): app/Listeners/Edge/RefreshEdgeCache.ts.
  'release:activated': [],
  // Geofence crossing webhooks (#183): app/Listeners/Webhooks/GeofenceEntered.ts, GeofenceExited.ts.
  'geofence:entered': [],
  'geofence:exited': [],
})
