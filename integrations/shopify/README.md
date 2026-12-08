# MapsHQ Address Autocomplete for Shopify (`#192`)

Adds MapsHQ address typeahead to Shopify Checkout (Checkout UI Extension) and customer
account address forms (Theme App Extension).

- Provisions a shop-domain-restricted publishable key (`https://<shop>.myshopify.com`) via `POST /integrations/shopify/install`.
- Maps US, UK, German, and European address formats (`mapToShopifyAddress`) including street-first vs house-number-first ordering.
- Restricts suggestions to the store's configured shipping zone countries.
- Revokes the shop's API key immediately via `POST /integrations/shopify/uninstall`.
- Privacy policy: https://mapshq.org/legal/privacy · Support: support@mapshq.org
