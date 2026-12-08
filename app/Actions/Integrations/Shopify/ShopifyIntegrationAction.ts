import { createApiKey, listApiKeys, revokeApiKey } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import Project from '../../../Models/Project'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../../Support/ApiError'
import { projectOwner } from '../../../Support/apiKeys'

const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i

/**
 * `POST /integrations/shopify/install` and `POST /integrations/shopify/uninstall` (#192):
 * provisions a shop-domain-restricted publishable key (`allowedOrigins: ['https://<shop>']`)
 * on install, and revokes all keys provisioned for that shop on uninstall.
 */
export default new Action({
  name: 'ShopifyIntegrationAction',
  description: 'Provision or revoke a domain-restricted publishable key for a Shopify store',
  method: 'POST',

  responses: {
    201: { description: 'Shop-scoped publishable key provisioned' },
    200: { description: 'Shop keys revoked on uninstall' },
    ...problemResponses('invalid_parameter', 'not_found', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      let body: Record<string, unknown>
      try {
        const parsed = await request.json()
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new ApiError('unprocessable', 'Request body must be a JSON object')
        body = parsed as Record<string, unknown>
      }
      catch (err) {
        if (err instanceof ApiError) throw err
        throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
      }

      const shop = String(body.shop ?? '').trim().toLowerCase()
      if (!SHOP_DOMAIN_RE.test(shop))
        throw invalidParameter('shop', 'shop must be a valid *.myshopify.com domain')

      const projectId = Number(body.project_id)
      if (!Number.isInteger(projectId) || projectId <= 0)
        throw invalidParameter('project_id', 'project_id must be a positive integer')

      const project = await Project.where('id', projectId).first()
      if (!project)
        throw new ApiError('not_found', `Project ${projectId} not found`)

      const path = new URL(request.url).pathname
      const keyName = `shopify:${shop}`
      const origin = `https://${shop}`

      if (path.endsWith('/uninstall')) {
        const existing = await listApiKeys(projectOwner(projectId))
        let revoked = 0
        for (const k of existing) {
          if (k.name === keyName && !k.revokedAt) {
            await revokeApiKey(k.id)
            revoked++
          }
        }
        return new Response(JSON.stringify({ shop, revoked }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      const allowedCountries = Array.isArray(body.shipping_countries)
        ? body.shipping_countries.map(c => String(c).toUpperCase()).filter(c => /^[A-Z]{2}$/.test(c))
        : []

      const created = await createApiKey({
        owner: projectOwner(projectId),
        name: keyName,
        kind: 'publishable',
        scopes: ['geocode'],
        allowedOrigins: [origin],
      })

      return new Response(JSON.stringify({
        shop,
        origin,
        project_id: projectId,
        key_id: created.key.id,
        publishable_key: created.plaintext,
        shipping_countries: allowedCountries,
      }), {
        status: 201,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
