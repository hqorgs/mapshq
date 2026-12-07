import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { HttpError } from '@stacksjs/error-handling'
import { response } from '@stacksjs/router'
import { formatAddress } from '../../Search/CountryProfile'
import { parseGeoParams } from '../../Search/params'
import { profileFor } from '../../Search/profiles'
import { suggestConfig, suggestDeps } from '../../Search/runtime'
import { suggest } from '../../Search/suggest'

/** How many addresses the billing form offers at once. */
const LIMIT = 5

/**
 * Addresses for the billing details form (#123), from MapsHQ's own suggest:
 * the same pipeline as `GET /v1/suggest`, run for the signed-in team's billing
 * page rather than a key, so it is never metered or billed to anyone. Each
 * suggestion comes back as the form's fields, its first line in the country's
 * own order (`10 Downing Street`, `Hauptstraße 5`).
 */
export default new Action({
  name: 'SuggestBillingAddressAction',
  description: 'Suggest billing addresses as they are typed',
  method: 'GET',

  async handle(request) {
    const q = String(request.get('q') ?? '').trim()
    if (q.length > config.mapshq.suggest.maxLength)
      throw new HttpError(422, `q must be at most ${config.mapshq.suggest.maxLength} characters`)
    if (q.length < 3)
      return response.json({ data: [] })
    const { params: limits, countries } = config.mapshq
    const country = String(request.get('country') ?? '').trim().toUpperCase()
    const params = parseGeoParams(name => (name === 'limit' ? String(LIMIT) : name === 'countries' && /^[A-Z]{2}$/.test(country) && (countries as readonly string[]).includes(country) ? country : undefined), {
      covered: countries,
      maxCountries: limits.maxCountries,
      maxLimit: limits.maxLimit,
      defaultLimit: LIMIT,
      originVerified: false,
      ipCountry: null,
    })
    const outcome = await suggest({ q, params }, await suggestDeps(), suggestConfig())
    const data = outcome.body.results.flatMap((result) => {
      const p = result.properties as Record<string, string | null | undefined>
      const code = String(p.country_code ?? '').toUpperCase()
      const profile = profileFor(code)
      if (!profile || !p.street)
        return []
      return [{
        text: result.text,
        line1: formatAddress({ number: p.house_number ?? null, street: p.street }, profile),
        line2: p.unit ?? '',
        city: p.city ?? '',
        postal_code: p.postcode ?? '',
        state: p.state ?? '',
        country: code,
      }]
    })
    return response.json({ data })
  },
})
