import type { NotificationPayload } from '@stacksjs/notifications'
import { afterEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { notificationEmailHtml, notificationEmailText } from '@stacksjs/notifications'
import { http } from '@stacksjs/testing'
import { EMAIL_PREVIEWS, emailPreviewsEnabled } from '../../app/Notifications/previews'
import { siteUrl } from '../../app/Support/seo'

/**
 * Every email MapsHQ sends its customers (#105), rendered in the MapsHQ frame
 * (resources/emails/notification.stx) as HTML and text: each says something
 * different in its subject, links only to the configured app URL, carries the
 * footer to email settings and support, and can never print a key, a card
 * number or a password.
 */

const EMAILS: Record<string, NotificationPayload> = Object.fromEntries(Object.entries(EMAIL_PREVIEWS).map(([name, build]) => [name, build()]))

/** Anything a customer email must never contain: a key, a card number, a password. */
const SECRET = /mapshq_(?:sk|pk)_[A-Za-z0-9]{6,}|\b(?:\d[ -]?){13,19}\b|password\s*[:=]/i

describe('the customer emails (#105)', () => {
  it('give every message its own subject', () => {
    const subjects = Object.values(EMAILS).map(p => p.subject)
    expect(subjects.filter((subject, i) => subjects.indexOf(subject) !== i)).toEqual([])

    // The preview text an inbox list shows under the subject: the frame's preheader.
    const previews = Object.values(EMAILS).map(p => String(p.eyebrow || p.body || p.subject || '').replace(/\s+/g, ' ').trim().slice(0, 140))
    expect(previews.filter(text => text.length < 20)).toEqual([])
    expect(previews.filter((text, i) => previews.indexOf(text) !== i)).toEqual([])
    for (const subject of subjects)
      expect(String(subject).length).toBeLessThanOrEqual(80)
  })

  for (const [name, payload] of Object.entries(EMAILS)) {
    it(`renders "${name}" in the MapsHQ frame, as HTML and text`, async () => {
      const html = await notificationEmailHtml(payload as never)
      const text = notificationEmailText(payload as never)
      const origin = siteUrl()

      expect(html).toContain('data-mapshq-footer')
      expect(html).toContain(`href="${origin}/dashboard/settings/notifications"`)
      expect(html).toContain(`href="${origin}/support"`)
      if (payload.action)
        expect(payload.action.url.startsWith(origin)).toBe(true)

      for (const part of [html, text, String(payload.subject)]) {
        expect(part).not.toMatch(SECRET)
        expect(part).not.toMatch(/[\u2013\u2014]/)
      }
      // Only the copyright line follows the calendar: the sample dates in the mails may be in this year too.
      const year = String(new Date().getFullYear())
      const stable = (part: string): string => part.split(`&copy; ${year} `).join('&copy; <year> ').split(origin).join('<app>').replace(/(<meta name="stx-build" content=")[^"]*"/, '$1<build>"')
      expect({ subject: payload.subject, text: stable(text), html: stable(html) }).toMatchSnapshot()
    })
  }
})

describe('email previews in local development (#105)', () => {
  const get = async (path: string): Promise<Response> => await http.get(path) as unknown as Response
  const app = config.app as { env?: string }
  const env = app.env
  afterEach(() => {
    app.env = env
  })

  it('are served only in local development', () => {
    expect(['local', 'development', 'dev'].map(e => emailPreviewsEnabled(e))).toEqual([true, true, true])
    expect(['test', 'staging', 'production', '', undefined].map(e => emailPreviewsEnabled(e))).toEqual([false, false, false, false, false])
  })

  it('answers 404 outside local development', async () => {
    const list = await get('/api/dev/emails')
    expect(list.status).toBe(404)
    expect((await get('/api/dev/emails/plan-changed')).status).toBe(404)
  })

  it('lists every email and renders each in HTML and text', async () => {
    app.env = 'development'
    const list = await get('/api/dev/emails')
    expect(list.status).toBe(200)
    const index = await list.text()
    for (const name of Object.keys(EMAIL_PREVIEWS))
      expect(index).toContain(`href="/api/dev/emails/${name}"`)

    const html = await get('/api/dev/emails/plan-changed')
    expect(html.headers.get('content-type')).toContain('text/html')
    expect(await html.text()).toContain('data-mapshq-footer')
    const text = await get('/api/dev/emails/plan-changed?format=text')
    expect(await text.text()).toStartWith('Subject: Your MapsHQ plan changed to Business')
    expect((await get('/api/dev/emails/no-such-email')).status).toBe(404)
  })
})
