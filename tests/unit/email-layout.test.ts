/**
 * The HQ email layout: provided natively by Stacks (`@stacksjs/defaults`
 * `resources/components/Email/EmailLayout.stx`), with MapsHQ's hosted raster
 * mark in `public/email-mark.png`.
 *
 * These tests pin that MapsHQ carries no local `EmailLayout.stx` override and
 * that every rendered framework and app email displays the HQ lockup, 30px
 * bullets, alert accent bar, site-root mark URL, and dark-mode chip rules.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { template } from '@stacksjs/email'

const ROOT = join(import.meta.dir, '../..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const FRAMEWORK = read('node_modules/@stacksjs/defaults/resources/components/Email/EmailLayout.stx')

describe('native Stacks email layout', () => {
  test('uses the framework EmailLayout with no local override', () => {
    expect(existsSync(join(ROOT, 'resources/components/Email/EmailLayout.stx'))).toBe(false)
    expect(FRAMEWORK).toContain('\'.email-list { padding-left: 30px !important; }\',')
  })
})

describe('the HQ lockup', () => {
  test('the mark is a 128px PNG, since mail clients do not render SVG', () => {
    const png = readFileSync(join(ROOT, 'public/email-mark.png'))
    expect([...png.subarray(1, 4)].map(b => String.fromCharCode(b)).join('')).toBe('PNG')
    expect(png.readUInt32BE(16)).toBe(128)
    expect(png.readUInt32BE(20)).toBe(128)
  })

  test('a framework email renders the mark, the name and the HQ chip', async () => {
    const { html } = await template('password-changed', {
      variables: { appName: 'MapsHQ', appUrl: 'https://mapshq.org', changedAt: 'now' },
      inline: true,
    })
    expect(html).toContain('src="https://mapshq.org/email-mark.png"')
    expect(html).toMatch(/class="email-brand-name"[^>]*>Maps</)
    expect(html).toMatch(/class="email-brand-chip"[^>]*>HQ</)
    expect(html).not.toContain('width:9px;height:9px;border-radius:5px')
  })

  test('the bullets sit 30px in, past the 20px the templates set inline', async () => {
    const { html } = await template('password-changed', {
      variables: { appName: 'MapsHQ', appUrl: 'https://mapshq.org', changedAt: 'now' },
      inline: true,
    })
    // The inliner puts the !important rule on the element; it beats the
    // template's own `padding:0 0 0 20px` wherever it lands.
    expect(html).toMatch(/<ul class="email-list" style="[^"]*padding-left:30px !important/)
  })

  test('an interpolated accentBar draws the bar for alert emails', async () => {
    const { html } = await template('notification', {
      variables: { appName: 'MapsHQ', appUrl: 'https://mapshq.org', level: 'error', title: 'Disk almost full', message: 'x' },
      inline: true,
    })
    expect(html).toMatch(/height:3px;[^"]*background-color:#/)
  })

  test('the app\'s own emails use the layout too, so they carry the lockup', async () => {
    for (const name of ['notification']) {
      const source = read(`resources/emails/${name}.stx`)
      expect({ name, layout: /<EmailLayout\s/.test(source) && !source.includes('<!DOCTYPE') }).toEqual({ name, layout: true })
      const { html } = await template(name, { variables: { appName: 'MapsHQ', appUrl: 'https://mapshq.org' }, inline: true })
      expect({ name, chip: /class="email-brand-chip"[^>]*>HQ</.test(html) }).toEqual({ name, chip: true })
      // An attribute that opens with an interpolation is not evaluated; the
      // digest's subject once arrived in inboxes as raw braces.
      expect({ name, raw: /&#123;|\{\{/.test(html) }).toEqual({ name, raw: false })
    }
  })

  test('a header that links deeper still loads the mark from the site root', async () => {
    const { html } = await template('password-changed', {
      variables: { appName: 'MapsHQ', appUrl: 'https://mapshq.org/dashboard/keys?x=1', changedAt: 'now' },
      inline: true,
    })
    expect(html).toContain('src="https://mapshq.org/email-mark.png"')
  })

  test('the chip turns dark with the rest of the card', () => {
    expect(FRAMEWORK).toContain('\'  .email-brand-chip { background-color: #27272a !important;')
    expect(FRAMEWORK).toContain('\'[data-ogsc] .email-brand-chip { background-color: #27272a !important;')
  })
})

describe('the order receipt', () => {
  test('comes from the framework template, which takes the items the mailer sends', async () => {
    // A scaffold-era copy in resources/emails read `itemRows`, which the
    // framework's sendOrderConfirmation never passes, so receipts listed no items.
    const { html } = await template('order-confirmation', {
      variables: { appName: 'MapsHQ', appUrl: 'https://mapshq.org', orderId: '1042', items: [{ name: 'Geocoding credits', qty: 2, lineTotalLabel: '$40.00' }], totalLabel: '$40.00' },
      inline: true,
    })
    expect(html).toContain('Geocoding credits')
    expect(html).toMatch(/class="email-brand-chip"[^>]*>HQ</)
  })
})
