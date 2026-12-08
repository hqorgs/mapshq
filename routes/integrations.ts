import { route } from '@stacksjs/router'

/**
 * E-commerce integration endpoints mounted under `/integrations` (#192 Shopify).
 */
route.group({ middleware: ['cors'] }, () => {
  route.post('/shopify/install', 'Actions/Integrations/Shopify/ShopifyIntegrationAction').skipCsrf()
  route.post('/shopify/uninstall', 'Actions/Integrations/Shopify/ShopifyIntegrationAction').skipCsrf()
})
