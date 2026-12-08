/**
 * WooCommerce Classic & Block Checkout address field mapper (#193).
 * Maps MapsHQ structured components into WooCommerce billing/shipping fields
 * including WooCommerce state codes and country-specific street formatting.
 */
const HOUSE_AFTER_STREET = new Set(['DE', 'AT', 'CH', 'NL', 'BE', 'ES', 'IT', 'PL', 'SE', 'NO', 'DK', 'FI', 'CZ', 'SK', 'HU'])

export function mapToWooCommerceAddress(components) {
  const country = String(components?.country_code ?? '').toUpperCase()
  const street = String(components?.street ?? '').trim()
  const house = String(components?.house_number ?? '').trim()
  const address_1 = HOUSE_AFTER_STREET.has(country)
    ? [street, house].filter(Boolean).join(' ')
    : [house, street].filter(Boolean).join(' ')
  return {
    address_1,
    address_2: String(components?.unit ?? '').trim(),
    city: String(components?.city ?? '').trim(),
    state: String(components?.state_code ?? components?.state ?? '').trim(),
    postcode: String(components?.postcode ?? '').trim(),
    country,
  }
}
