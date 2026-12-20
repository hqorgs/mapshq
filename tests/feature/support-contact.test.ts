import process from 'node:process'
import { afterEach, describe, expect, it } from 'bun:test'
import { config, installRequestContext } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { supportContact } from '../../app/Support/supportContact'

/**
 * "Contact support" on the billing page and in the quota alerts (#108): both
 * reach the same inbox as the sidebar launcher, a mail to support@mapshq.org
 * until HQ.support is connected and its inbox once it is.
 */

const services = config.services as Record<string, unknown>
const saved = services.supporthq

afterEach(() => {
  services.supporthq = saved
})

const render = async (view: string, locale = 'en'): Promise<string> => {
  installRequestContext(() => ({ locale, path: locale === 'en' ? '/' : `/${locale}/` }))
  return await renderTemplate(`resources/views/${view}`, { options: await loadStxConfig(process.cwd()), context: {} })
}

describe('contact support (#108)', () => {
  it('mails the support address until HQ.support is connected', () => {
    services.supporthq = { enabled: false }
    expect(supportContact()).toEqual({ href: 'mailto:support@mapshq.org', external: false })
  })

  it('opens the HQ.support inbox once it is connected', () => {
    services.supporthq = { enabled: true, key: 'sk_test', url: 'https://inbox.hq.test' }
    expect(supportContact()).toEqual({ href: 'https://inbox.hq.test', external: true })
  })

  it('offers it under the invoices on the billing page', async () => {
    services.supporthq = { enabled: false }
    const html = await render('dashboard/billing.stx')
    const at = html.indexOf('data-billing="support"')
    expect(at).toBeGreaterThan(-1)
    const line = html.slice(at, html.indexOf('</p>', at))
    expect(line).toContain('href="mailto:support@mapshq.org"')
    expect(line).toContain('Contact support')
    expect(line).not.toContain('target=')
  })

  it('offers it in the quota alerts on the overview, with the inbox handed to the browser', async () => {
    services.supporthq = { enabled: true, key: 'sk_test', url: 'https://inbox.hq.test' }
    const html = await render('dashboard/index.stx')
    expect(html).toContain('data-overview-support')
    expect(html).toContain('https://inbox.hq.test')
  })

  it('publishes the hours, the reply time and what to send on /support, from the one config', async () => {
    services.supporthq = { enabled: false }
    const { hours, replyBusinessDays, email } = config.mapshq.support
    const html = await render('support.stx')
    expect(html).toContain('data-support-page')
    expect(html).toContain(`Monday to Friday, ${hours.from} to ${hours.to} ${hours.timezone}.`)
    expect(html).toContain(`We reply within ${replyBusinessDays} business day`)
    expect(html).toContain(`href="mailto:${email}"`)
    expect(html).toContain('request_id')
    expect(html).toContain('Never send an API key or a password.')

    const german = await render('support.stx', 'de')
    expect(german).toContain(`Montag bis Freitag, ${hours.from} bis ${hours.to} ${hours.timezone}.`)
    expect(german).toContain('Support kontaktieren')
  })

  it('links /support from the site footer and the docs header', async () => {
    const { footerGroups } = await import('../../resources/data/navigation')
    expect(footerGroups.flatMap(group => group.links.map(link => link.href))).toContain('/support')
    const { default: docs } = await import('../../config/docs')
    expect((docs as { nav: Array<{ text: string, link: string }> }).nav).toContainEqual({ text: 'Support', link: 'https://mapshq.org/support' })
  })

  it('puts the help widget beside the docs, as in the dashboard, and keeps it off the home page', async () => {
    expect(await render('styleguide/docs-layout.stx')).toContain('data-support-widget')
    expect(await render('index.stx')).not.toContain('data-support-widget')
  })
})
