import { describe, expect, it } from 'bun:test'
import { parseOidcIdToken, parseSamlResponse } from '../../../app/Support/Enterprise/sso'

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.test-signature`
}

function makeSamlXml(opts: {
  status?: string
  issuer?: string
  notBefore?: string
  notOnOrAfter?: string
  email?: string
  name?: string
  groups?: string[]
}): string {
  const status = opts.status ?? 'urn:oasis:names:tc:SAML:2.0:status:Success'
  const issuer = opts.issuer ?? 'https://idp.acme.test/saml'
  const notBefore = opts.notBefore ?? '2026-12-01T00:00:00Z'
  const notOnOrAfter = opts.notOnOrAfter ?? '2026-12-31T00:00:00Z'
  const email = opts.email ?? 'alice@acme.test'
  const groupsXml = (opts.groups ?? ['Maps-Admins', 'Engineering'])
    .map(g => `<saml:AttributeValue>${g}</saml:AttributeValue>`)
    .join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
  <saml:Issuer>${issuer}</saml:Issuer>
  <samlp:Status><samlp:StatusCode Value="${status}"/></samlp:Status>
  <saml:Assertion>
    <saml:Subject><saml:NameID>${email}</saml:NameID></saml:Subject>
    <saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notOnOrAfter}"/>
    <saml:AttributeStatement>
      <saml:Attribute Name="displayName"><saml:AttributeValue>${opts.name ?? 'Alice &amp; Bob'}</saml:AttributeValue></saml:Attribute>
      <saml:Attribute Name="groups">${groupsXml}</saml:Attribute>
    </saml:AttributeStatement>
  </saml:Assertion>
</samlp:Response>`
}

describe('Enterprise SSO SAML 2.0 & OIDC parsers (#196)', () => {
  const fixedNow = new Date('2026-12-10T12:00:00Z')

  it('parses raw and base64-encoded SAML 2.0 responses with XML entity decoding', () => {
    const xml = makeSamlXml({})
    const fromXml = parseSamlResponse(xml, { expectedIssuer: 'https://idp.acme.test/saml', now: fixedNow })
    expect(fromXml.email).toBe('alice@acme.test')
    expect(fromXml.name).toBe('Alice & Bob')
    expect(fromXml.groups).toEqual(['Maps-Admins', 'Engineering'])

    const b64 = Buffer.from(xml, 'utf-8').toString('base64')
    const fromB64 = parseSamlResponse(b64, { expectedIssuer: 'https://idp.acme.test/saml', now: fixedNow })
    expect(fromB64.email).toBe('alice@acme.test')
    expect(fromB64.groups).toEqual(['Maps-Admins', 'Engineering'])
  })

  it('rejects SAML failure status, issuer mismatch, expired and future assertions', () => {
    expect(() => parseSamlResponse(makeSamlXml({ status: 'urn:oasis:names:tc:SAML:2.0:status:AuthnFailed' }), { now: fixedNow }))
      .toThrow(/AuthnFailed/)
    expect(() => parseSamlResponse(makeSamlXml({ issuer: 'https://evil.test' }), { expectedIssuer: 'https://idp.acme.test/saml', now: fixedNow }))
      .toThrow(/Issuer mismatch/)
    expect(() => parseSamlResponse(makeSamlXml({ notOnOrAfter: '2026-12-01T00:00:00Z' }), { now: fixedNow }))
      .toThrow(/expired/)
    expect(() => parseSamlResponse(makeSamlXml({ notBefore: '2026-12-20T00:00:00Z' }), { now: fixedNow }))
      .toThrow(/not yet valid/)
  })

  it('parses valid OIDC JWT id_tokens and enforces iss, aud, exp, and email_verified', () => {
    const nowSec = Math.floor(fixedNow.getTime() / 1000)
    const token = makeJwt({
      iss: 'https://accounts.acme.test',
      aud: 'mapshq-client-123',
      exp: nowSec + 3600,
      email: 'bob@acme.test',
      email_verified: true,
      name: 'Bob Ops',
      groups: ['Billing'],
    })

    const parsed = parseOidcIdToken(token, {
      expectedIssuer: 'https://accounts.acme.test/',
      expectedAudience: 'mapshq-client-123',
      now: fixedNow,
    })
    expect(parsed.email).toBe('bob@acme.test')
    expect(parsed.name).toBe('Bob Ops')
    expect(parsed.groups).toEqual(['Billing'])

    expect(() => parseOidcIdToken(token, { expectedIssuer: 'https://other.test', now: fixedNow })).toThrow(/issuer mismatch/i)
    expect(() => parseOidcIdToken(token, { expectedAudience: 'wrong-client', now: fixedNow })).toThrow(/audience mismatch/i)

    const expired = makeJwt({ iss: 'https://accounts.acme.test', aud: 'mapshq-client-123', exp: nowSec - 600, email: 'bob@acme.test' })
    expect(() => parseOidcIdToken(expired, { now: fixedNow })).toThrow(/expired/i)

    const unverified = makeJwt({ iss: 'https://accounts.acme.test', aud: 'mapshq-client-123', exp: nowSec + 600, email: 'bob@acme.test', email_verified: false })
    expect(() => parseOidcIdToken(unverified, { now: fixedNow })).toThrow(/not verified/i)
  })
})
