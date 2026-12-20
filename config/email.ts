import type { EmailConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'
import mapshq from './mapshq'

/**
 * Mail goes out through CommsHQ (#104). In production and staging that is
 * `buddy hq:connect commshq`'s `COMMSHQ_KEY`; without it every send fails
 * loudly rather than quietly going nowhere. A mailer named in `.env` wins
 * (`MAIL_MAILER=smtp` locally, the `buddy mail:dev` catcher); any other
 * environment that names none only logs mail, so local development never
 * reaches a real inbox, CommsHQ key or not. Test runs capture mail.
 *
 * The framework reads this default before `MAIL_MAILER`, so the `.env` value
 * has to be read here, as the framework's own `config/email.ts` does.
 *
 * Transactional mail is from a no-reply address on mapshq.org. A reply goes to
 * support (`config/mapshq.ts` `support.email`), the inbox HQ.support (#108)
 * answers, unless a message names its own reply-to.
 */
export default {
  default: env.MAIL_MAILER || (['production', 'staging'].includes(String(env.APP_ENV)) ? 'commshq' : 'log'),

  from: {
    name: env.MAIL_FROM_NAME || 'MapsHQ',
    address: env.MAIL_FROM_ADDRESS || 'no-reply@mapshq.org',
  },

  replyTo: {
    name: 'MapsHQ Support',
    address: mapshq.support.email,
  },

  domain: env.MAIL_DOMAIN || env.APP_DOMAIN || 'mapshq.org',
  /**
   * support@mapshq.org (#104, #108): the published support and reply-to
   * address, a mailbox on the HQ mail server (mail.stacksjs.com's box, reached
   * as mail.mapshq.org). Its first password is generated into
   * `.env.production` (`MAIL_PASSWORD_SUPPORT`, encrypted) and must be changed
   * at the first webmail sign-in; after that it is the owner's.
   */
  mailboxes: [
    { email: 'support', displayName: 'MapsHQ Support', passwordPolicy: 'initial-change' },
  ],
  forwards: {},
  url: env.APP_URL || 'mapshq.localhost',
  charset: 'UTF-8',

  server: {
    // MapsHQ's mail domain lives on the shared HQ mail server: `buddy
    // mail:provision --env production` registers mapshq.org there, keeps its
    // DKIM key and DNS, and creates the mailboxes above.
    enabled: true,
    generatePasswords: true,
    // DMARC aggregate reports go to the domain's one real inbox, whatever
    // env file the command that publishes the record happened to read.
    dmarc: { reportTo: 'support@mapshq.org' },
    scan: true,
    subdomain: 'mail',
    // Gmail Postmaster Tools shows how Gmail receives your mail. Add your
    // domain at https://postmaster.google.com, paste the TXT value it shows,
    // and every deploy keeps it published.
    // postmaster: { google: 'google-site-verification=...' },
  },
} satisfies EmailConfig
