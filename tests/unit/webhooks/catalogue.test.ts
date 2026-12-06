import { describe, expect, it } from 'bun:test'
import { readdirSync } from 'node:fs'
import { config } from '@stacksjs/config'
import skeleton from '../../../docs/openapi/v1.skeleton.json'

/**
 * The webhook events MapsHQ sends (#86) are declared once, in
 * config/notification.ts, and described for customers in the OpenAPI
 * document's `webhooks`. Every declared event is described, nothing else is,
 * and every internal event a listener turns into one is in the catalogue.
 */

const declared = Object.keys((config.notification as { webhooks?: { events?: Record<string, unknown> } }).webhooks?.events ?? {})
const described = skeleton as unknown as { webhooks: Record<string, unknown>, components: { schemas: Record<string, { required?: string[], properties?: Record<string, unknown> }> } }

describe('webhook event catalogue (#86)', () => {
  it('describes exactly the declared events', () => {
    expect(declared.length).toBeGreaterThan(0)
    expect(Object.keys(described.webhooks).sort()).toEqual([...declared].sort())
  })

  it('gives every event a data schema whose required fields it defines', () => {
    for (const name of declared) {
      const schema = described.components.schemas[`WebhookData_${name.replace('.', '_')}`]
      expect(schema).toBeTruthy()
      for (const field of schema!.required ?? [])
        expect(Object.keys(schema!.properties ?? {})).toContain(field)
      expect(schema!.required).toEqual(expect.arrayContaining(['api_version', 'team_id']))
    }
  })

  it('has a listener for every declared event, sending only declared events', async () => {
    const dir = `${import.meta.dir}/../../../app/Listeners/Webhooks`
    const sent = new Set<string>()
    for (const file of readdirSync(dir).filter(f => f.endsWith('.ts'))) {
      const source = await Bun.file(`${dir}/${file}`).text()
      for (const match of source.matchAll(/sendTeamWebhook\([^,]+,\s*'([\w.]+)'/g))
        sent.add(match[1]!)
    }
    expect([...sent].sort()).toEqual([...declared].sort())
  })
})
