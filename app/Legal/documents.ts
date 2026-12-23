/**
 * The legal documents (#87) and their versions, read by the pages under
 * resources/views/legal/ and the footer.
 *
 * Every document is a DRAFT until a qualified person has reviewed it (the
 * unchecked review item on #87). `effective` stays null until then, and the
 * pages say so at the top.
 */

import { currentTermsVersion } from './terms'

export interface LegalDocument {
  slug: 'terms' | 'privacy' | 'dpa' | 'acceptable-use' | 'subprocessors'
  title: string
  version: string
  /** ISO date the document takes effect, or null while it is a draft. */
  effective: string | null
  /** ISO date of the last edit. */
  updated: string
}

export const LEGAL_DOCUMENTS: LegalDocument[] = [
  { slug: 'terms', title: 'Terms of service', version: currentTermsVersion(), effective: null, updated: '2026-12-01' },
  { slug: 'privacy', title: 'Privacy policy', version: '0.1-draft', effective: null, updated: '2026-12-22' },
  { slug: 'dpa', title: 'Data processing addendum', version: '0.1-draft', effective: null, updated: '2026-12-01' },
  { slug: 'acceptable-use', title: 'Acceptable use policy', version: '0.1-draft', effective: null, updated: '2026-12-01' },
  { slug: 'subprocessors', title: 'Subprocessors', version: '0.1-draft', effective: null, updated: '2026-12-22' },
]

export function legalDocument(slug: LegalDocument['slug']): LegalDocument {
  const doc = LEGAL_DOCUMENTS.find(d => d.slug === slug)
  if (!doc)
    throw new Error(`Unknown legal document: ${slug}`)
  return doc
}

export interface Subprocessor {
  name: string
  purpose: string
  data: string
  location: string
  /** Set while a fact about this entry still needs confirming in legal review. */
  confirm?: string
}

/**
 * Who processes personal data for MapsHQ, shown on /legal/subprocessors and
 * referenced by the DPA. Matches DEPLOY.md (AWS us-east-1 behind Cloudflare,
 * tiles on Cloudflare R2), config/payment.ts (Stripe), config/analytics.ts
 * (AnalyticsHQ), config/monitoring.ts (BugHQ) and config/logging.ts (LogHQ).
 */
export const SUBPROCESSORS: Subprocessor[] = [
  { name: 'Amazon Web Services, Inc.', purpose: 'Hosting: the API, dashboard, database and backups', data: 'Everything the Service stores', location: 'United States (us-east-1)' },
  { name: 'Cloudflare, Inc.', purpose: 'DNS, TLS termination, proxying and caching in front of the Service; map tile storage and delivery', data: 'Requests in transit, including IP addresses and query strings', location: 'Global edge network; tile storage in the United States', confirm: 'tile storage location' },
  { name: 'Stripe, Inc.', purpose: 'Payments, invoices and tax calculation', data: 'Billing contact, payment method, invoices', location: 'United States' },
  { name: 'CommsHQ (Stacks)', purpose: 'Transactional email', data: 'Account email addresses and the content of service email', location: 'United States', confirm: 'operator, entity and location' },
  { name: 'BugHQ (Stacks)', purpose: 'Error reporting', data: 'Error reports with request data redacted (no search text, shortened IP addresses)', location: 'United States', confirm: 'operator, entity and location' },
  { name: 'LogHQ (Stacks)', purpose: 'Request logs, for finding and fixing faults', data: 'A sample of API requests and every failed or slow one: account, project and key ids, endpoint, country and timing (no search text, no IP addresses, unless a customer agrees to debug logging for a support case)', location: 'United States', confirm: 'operator, entity and location' },
  { name: 'AnalyticsHQ (Stacks)', purpose: 'Cookie-free website analytics', data: 'Page views on mapshq.org without cookies, search text or account identifiers', location: 'United States', confirm: 'operator, entity and location' },
]
