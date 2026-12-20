import { config } from '@stacksjs/config'

/**
 * Where "Contact support" goes (#108): the HQ.support inbox once
 * `buddy hq:connect supporthq` has connected it, and until then a mail to the
 * support address (`config/mapshq.ts` `support.email`), which HQ.support also
 * answers. The sidebar launcher, the billing page and the quota alerts all link
 * here, so a customer reaches the same inbox from each.
 */
export interface SupportContact {
  href: string
  /** The inbox is another site, so the link opens in a new tab. */
  external: boolean
}

export function supportContact(): SupportContact {
  const support = (config.services as Record<string, { url?: string, enabled?: boolean, key?: string } | undefined> | undefined)?.supporthq
  if (support?.enabled && support.key)
    return { href: support.url || 'https://hq.support', external: true }
  const email = (config as { mapshq?: { support?: { email?: string } } }).mapshq?.support?.email || 'support@mapshq.org'
  return { href: `mailto:${email}`, external: false }
}
