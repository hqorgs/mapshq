import { describe, expect, it } from 'bun:test'
import { twoFactorRequiredBody } from '../../app/Support/two-factor'
import { apiMessage, apiRefusal } from '../../resources/functions/apiRefusal'

describe('what a refused request says on a dashboard page', () => {
  it('prefers the sentence to the status name the framework sends beside it', () => {
    expect(apiMessage({ error: 'Forbidden', message: 'Your role cannot manage billing.' }, 'x')).toBe('Your role cannot manage billing.')
    expect(apiMessage({ error: 'That code is not right.' }, 'x')).toBe('That code is not right.')
    expect(apiMessage({}, 'It did not work.')).toBe('It did not work.')
    expect(apiMessage(null, 'It did not work.')).toBe('It did not work.')
  })

  it('offers the next step each refusal has, and none for a role', () => {
    const of = (data: unknown) => apiRefusal(data, 'No.', '/dashboard/billing')
    expect(of({ error: 'Forbidden', message: 'Your email address is not verified.', details: { code: 'email_not_verified' } })).toMatchObject({ reason: 'email', href: '/email/verify' })
    expect(of({ code: 'terms_not_accepted', message: 'Accept them.', accept_url: '/legal/accept' })).toMatchObject({ reason: 'terms', message: 'Accept them.', href: '/legal/accept?return=%2Fdashboard%2Fbilling' })
    expect(of(twoFactorRequiredBody())).toMatchObject({ reason: 'two-factor', href: '/dashboard/settings/security?required=1&return=%2Fdashboard%2Fbilling' })
    expect(of({ error: 'Forbidden', message: 'Your role cannot do this.' })).toEqual({ reason: 'role', message: 'Your role cannot do this.', href: '', action: '' })
  })
})
