import type { EmailConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'
import mapshq from './mapshq'

/**
 * Mail goes out through CommsHQ (#104). In production and staging that is
 * `buddy hq:connect commshq`'s `COMMSHQ_KEY`; without it every send fails
 * loudly rather than quietly going nowhere. Local development names its own
 * mailer in `.env` (`MAIL_MAILER=smtp`, the `buddy mail:dev` catcher), and
 * test runs capture mail, both of which the framework prefers over this default.
 *
 * Transactional mail is from a no-reply address on mapshq.org. A reply goes to
 * support (`config/mapshq.ts` `support.email`), the inbox HQ.support (#108)
 * answers, unless a message names its own reply-to.
 */
export default {
  default: 'commshq',

  from: {
    name: env.MAIL_FROM_NAME || 'MapsHQ',
    address: env.MAIL_FROM_ADDRESS || 'no-reply@mapshq.org',
  },

  replyTo: {
    name: 'MapsHQ Support',
    address: mapshq.support.email,
  },

  domain: env.MAIL_DOMAIN || env.APP_DOMAIN || 'mapshq.org',
  mailboxes: [],
  forwards: {},
  url: env.APP_URL || 'mapshq.localhost',
  charset: 'UTF-8',

  server: {
    // Explicit opt-in: a generated application must never reconcile the
    // framework repository's shared mail server or mailboxes.
    enabled: false,
    scan: true,
    subdomain: 'mail',
    // Gmail Postmaster Tools shows how Gmail receives your mail. Add your
    // domain at https://postmaster.google.com, paste the TXT value it shows,
    // and every deploy keeps it published.
    // postmaster: { google: 'google-site-verification=...' },
  },
} satisfies EmailConfig
