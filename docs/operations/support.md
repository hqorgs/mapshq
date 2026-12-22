# Customer Support & HQ.support Operations (#108)

MapsHQ uses **HQ.support** (`config/services.ts` → `supporthq`) for customer support conversations and routes `support@mapshq.org` replies (#104) into the same inbox.

## Support hours & response targets

- **Hours:** Monday–Friday, 09:00–18:00 UTC (excluding major holidays).
- **First response targets:**
  - Free & Starter plans: within 2 business days.
  - Growth & Scale plans: within 1 business day.
  - Enterprise plans: per contract SLA (4-hour P1 response).

## Signed identity (`GET /api/support/identity`)

`app/Actions/Support/SignIdentityAction.ts` signs `{ userId, email, name, teamId, plan, usageMonth, lastErrorRequestId, issuedAt }` with HMAC-SHA256 using `SUPPORTHQ_KEY` (`app/Support/supportIdentity.ts`). API keys, key hashes, and payment secrets are never included in identity claims.

## Saved replies

1. **API key setup & browser origin allowlist:** explain the difference between secret keys (`mapshq_sk_*`, server-side only) and publishable keys (`mapshq_pk_*`, browser-side with explicit origin allowlist), linking to `/docs/quickstart`.
2. **Quota exceeded (`429`) & upgrading:** explain that Free stops at its monthly cap while paid plans continue into metered overage, and link to `/dashboard/billing`.
3. **Country coverage & missing house numbers:** link to `/coverage` to explain `rooftop`, `interpolated`, `street`, and `place` coverage levels and how to report an address correction via `POST /v1/corrections`.
4. **Attribution & permanent storage:** link to `GET /v1/attribution`, `/legal/terms`, and `docs/legal/data-licences.md` for required source credits and `permanent=true` rules.
5. **Invoices, VAT/tax ID & billing portal:** guide owners/billing members to `/dashboard/billing` → "Manage in Stripe" and "Billing details" to update company name, address, or tax ID.
