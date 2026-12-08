/**
 * Shopify Checkout UI & Theme Extension address field mapper (#192).
 * Maps MapsHQ structured components into Shopify's ShippingAddress fields
 * per country profile (US, GB, DE, CA, FR, etc.).
 */

export interface MapsHQComponents {
  house_number?: string | null
  unit?: string | null
  street?: string | null
  city?: string | null
  state?: string | null
  state_code?: string | null
  postcode?: string | null
  country_code?: string | null
}

export interface ShopifyAddressFields {
  address1: string
  address2: string
  city: string
  provinceCode: string
  zip: string
  countryCode: string
}

const HOUSE_AFTER_STREET = new Set(['DE', 'AT', 'CH', 'NL', 'BE', 'ES', 'IT', 'PL', 'SE', 'NO', 'DK', 'FI', 'CZ', 'SK', 'HU'])

export function mapToShopifyAddress(components: MapsHQComponents): ShopifyAddressFields {
  const countryCode = (components.country_code ?? '').toUpperCase()
  const street = (components.street ?? '').trim()
  const house = (components.house_number ?? '').trim()
  const address1 = HOUSE_AFTER_STREET.has(countryCode)
    ? [street, house].filter(Boolean).join(' ')
    : [house, street].filter(Boolean).join(' ')
  return {
    address1,
    address2: (components.unit ?? '').trim(),
    city: (components.city ?? '').trim(),
    provinceCode: (components.state_code ?? components.state ?? '').trim(),
    zip: (components.postcode ?? '').trim(),
    countryCode,
  }
}
