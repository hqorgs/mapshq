import type { AuthConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'
import mapshq from './mapshq'

const tokenExpiry = env.AUTH_TOKEN_EXPIRY || 60 * 60 * 1000

/**
 * **Authentication Configuration**
 *
 * This configuration defines all of your authentication options. Because Stacks is fully-typed,
 * you may hover any of the options below and the definitions will be provided. In case
 * you have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  /**
   * Whether the framework's account models load (Team, Referral, Subscriber,
   * Subscription, Site, ...). The auth routes are chosen separately, by
   * `STACKS_DEFAULT_ROUTES` - `false` here does not take `/login` down.
   */
  enabled: true,

  /**
   * The authentication guard to use for your application.
   */
  default: 'api',

  /**
   * The authentication guards available for your application.
   */
  guards: {
    api: {
      driver: 'token',
      provider: 'users',
    },
  },

  /**
   * The authentication providers available for your application.
   */
  providers: {
    users: {
      driver: 'database',
      table: 'users',
    },
  },

  /**
   * The username field used for authentication.
   */
  username: env.AUTH_USERNAME_FIELD || 'email',

  /**
   * The password field used for authentication.
   */
  password: env.AUTH_PASSWORD_FIELD || 'password',

  /**
   * Access-token expiry in milliseconds (default: 1 hour).
   *
   * Access tokens are deliberately short-lived: a leaked bearer (logs,
   * proxy, browser storage) is then usable for an hour, not a month. The
   * paired refresh token (`refreshTokenExpiry`) carries the long-lived
   * session and is rotated on use, so UX is unaffected.
   */
  tokenExpiry,

  /**
   * Refresh-token expiry in milliseconds (default: 30 days). This is the
   * long-lived credential exchanged for fresh access tokens.
   */
  refreshTokenExpiry: env.AUTH_REFRESH_TOKEN_EXPIRY || 30 * 24 * 60 * 60 * 1000,

  /**
   * First-party browser-session policy. Lifetimes are absolute milliseconds.
   *
   * Matching the ordinary access-token lifetime preserves existing behavior.
   * Apps can give the remember checkbox a longer tier, or set
   * `withRefreshToken: false` for a fixed-lifetime cookie session.
   */
  browserSession: {
    baselineLifetime: tokenExpiry,
    rememberedLifetime: tokenExpiry,
    withRefreshToken: true,
  },

  /**
   * Passkeys (#72): sign in with a fingerprint, face or device PIN from the
   * login page, and manage them at /dashboard/settings/security. The origin
   * is the app's own, from APP_URL; set PASSKEY_ORIGIN only when the site is
   * served from a different origin than that.
   */
  passkeys: {
    enabled: true,
    origin: env.PASSKEY_ORIGIN || undefined,
    name: 'MapsHQ',
  },

  /**
   * OAuth 2.0 authorization server. This is separate from social sign-in,
   * where Stacks acts as a client of GitHub or another provider.
   *
   * Keep this disabled until the provider routes and persistence release gate
   * are complete. When enabled, the profile supports authorization code with
   * S256 PKCE and rotating refresh tokens. Set clientCredentials to true to
   * allow confidential machine clients to mint access-only tokens. Set
   * introspection to true to expose protected resource-server token
   * introspection. Set subjectEligibility when the app has disabled or
   * suspended account states beyond the existence of a users row. Implicit
   * and password grants are not supported.
   */
  oauthProvider: {
    enabled: false,
    issuer: env.APP_URL,
    clientCredentials: false,
    introspection: false,
    scopes: {},
    resources: {},
    clientTypes: ['confidential', 'public'],
    lifetimes: {
      authorizationRequest: 10 * 60 * 1000,
      authorizationCode: 10 * 60 * 1000,
      accessToken: tokenExpiry,
      refreshToken: env.AUTH_REFRESH_TOKEN_EXPIRY || 30 * 24 * 60 * 60 * 1000,
    },
    consent: {
      rememberFor: 0,
      view: 'auth/oauth/consent',
    },
  },

  /**
   * Browser cookie attributes shared by issuance and logout.
   *
   * Leave `maxAge` unset for framework browser sessions: their actual issued
   * token lifetime is authoritative. `secure` also defaults from APP_URL.
   */
  cookie: {
    name: 'auth-token',
    path: '/',
    sameSite: 'Lax',
    // domain: '.example.com',
    // secure: true,
  },

  /**
   * Registration. Every account owner is a team (#69): a new user gets a
   * personal team, with them as owner, in the registration's transaction.
   *
   * Signing up agrees to the terms in force (#87): the form links them, the
   * action refuses a sign-up that did not agree, and
   * app/Listeners/Legal/RecordSignupTerms.ts records the acceptance on the
   * new personal team, so the first request does not ask again.
   */
  registration: {
    personalTeams: true,
    terms: {
      url: '/legal/terms',
      privacyUrl: '/legal/privacy',
      version: mapshq.legal.termsVersion,
    },
  },

  /**
   * The token abilities that are granted by default.
   */
  defaultAbilities: ['*'],

  /**
   * The token name used when creating new tokens.
   */
  defaultTokenName: 'auth-token',

  /**
   * Password reset configuration.
   */
  passwordReset: {
    /**
     * Token expiration time in minutes.
     * After this time, the reset link becomes invalid.
     *
     * @default 60
     */
    expire: env.AUTH_PASSWORD_RESET_EXPIRE ||60,

    /**
     * Throttle time in seconds between password reset requests.
     * Users must wait this long before requesting another reset email.
     *
     * @default 60
     */
    throttle: env.AUTH_PASSWORD_RESET_THROTTLE ||60,
  },

  /**
   * Email verification (#71). Signing up mails a link to the address given;
   * opening it marks the address verified and lands on /email/verify, which
   * says how it went. Creating or rotating an API key, and changing the plan,
   * need a verified address (`verified` in routes/api.ts), so a key is never
   * issued to a mailbox nobody has shown they read. A day is long enough for
   * a link opened the next morning; the page resends one when it has expired.
   */
  emailVerification: {
    expire: 24 * 60,
    redirectTo: '/email/verify',
    sendOnRegister: true,
  },

  /** The link that confirms a changed address lands on the page the change was asked for on (#258). */
  emailChange: {
    redirectTo: '/dashboard/settings/profile',
  },

  /**
   * Social sign-in (#73): GitHub and Google, offered on the sign-in and
   * sign-up pages once their credentials are in config/services.ts.
   *
   * `link`: a provider account signs into the account here with the same
   * address only when the provider has verified it AND this account has.
   * That gives nobody more than a password reset to that mailbox already
   * would, and a team that requires two-factor still asks for the code. An
   * address either side has not verified is refused, with a pointer to
   * connecting the provider from settings after signing in.
   *
   * A first sign-in creates the account with a personal team, the welcome
   * mail and a default project, like a sign-up, and the team is asked to
   * accept the terms on its first page (EnsureTermsAccepted), since no
   * checkbox was ticked on this path. The team, the `user:registered`
   * listeners and the login page redeeming the hand-off come with the Stacks
   * release that carries stacksjs/stacks@1e74ea86ca; earlier releases create
   * the user only.
   */
  socials: {
    matching: 'link',
  },

  /**
   * Magic-link (passwordless) sign-in. Off by default; parent-portal style
   * apps flip it on so low-friction audiences never need a password.
   */
  magicLink: {
    enabled: false,

    /**
     * Link expiration time in minutes.
     *
     * @default 15
     */
    expire: 15,

    /**
     * Render a "Continue" button instead of auto-submitting the consume
     * request on the interstitial page.
     *
     * @default false
     */
    confirmInteraction: false,

    /**
     * Where a consumed link lands when the send didn't say.
     *
     * @default '/'
     */
    redirectDefault: '/',
  },

  /**
   * The people who administer this application, by email. `./buddy
   * seed:admins` creates any missing account (verified, unknown password)
   * and grants each one `adminRole`. Grants only; safe on every deploy.
   *
   * @default []
   */
  admins: [],

  /**
   * API keys (#70, ADR 0004): sent as `X-MapsHQ-Key`, prefixed so a leaked key is
   * recognisable (`mapshq_pk_` publishable, `mapshq_sk_` secret). Lookups are cached
   * per process for 30 s, which bounds how long a revoked key keeps working
   * elsewhere; `last_used_at` is written in batches.
   */
  /**
   * Team roles (#84, stacksjs/stacks#3590). `billing` manages the plan and
   * receives usage and invoice mail with the owner (#81), without admin
   * rights over keys and members.
   */
  teams: {
    roles: ['owner', 'admin', 'billing', 'member', 'viewer'],
    // Who invites, changes roles and removes members: `members.manage` in
    // config/mapshq.ts `teamPermissions` (a test keeps the two equal).
    managers: ['owner', 'admin'],
    // Seats come from the team's plan (config/saas.ts `limits.seats`); active
    // members and pending invitations both take one.
    seatLimit: async (teamId: number) => {
      const { entitlementsFor } = await import('../app/Billing/entitlements')
      return (await entitlementsFor(teamId)).seats
    },
    // Deleting a team (#125): refused while a paid plan runs; otherwise its
    // keys are revoked, projects archived, webhooks and batch jobs removed
    // before the framework deletes the team (app/Support/team-deletion.ts).
    beforeDelete: async (teamId: number) => {
      const { beforeTeamDelete } = await import('../app/Support/team-deletion')
      await beforeTeamDelete(teamId)
    },
  },

  apiKeys: {
    header: 'X-MapsHQ-Key',
    prefixes: { publishable: 'mapshq_pk_', secret: 'mapshq_sk_' },
    cacheTtlSeconds: 30,
    negativeCacheTtlSeconds: 30,
    usageFlushSeconds: 60,
  },
} satisfies AuthConfig
