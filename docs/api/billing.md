# Billing: subscriptions, invoices and Stripe webhooks

A team is what a subscription entitles; the member who checks out pays with their Stripe
customer. Plans, prices and allowances are in `config/saas.ts`. Usage, quotas, notices and
overage are in [usage-metering.md](./usage-metering.md).

## Dashboard endpoints (#77)

Under `/api/billing`, behind `auth`, `verified`, `billing.manage` (`team:owner,billing`) and `terms`, so only a
team's owners and billing members reach them (`app/Billing/subscriptions.ts`):

| Method and path | Does |
|---|---|
| `GET /api/billing` | The plan, subscription status, price, `ends_at`, any scheduled plan change, and the prices on sale |
| `POST /api/billing/checkout` `{ plan }` | A hosted Stripe Checkout for a paid price (`mapshq_pro_monthly`...), with the plan's overage prices and tax id entry. 409 if the team already pays |
| `POST /api/billing/plan` `{ plan }` | A dearer price applies now, prorated; a cheaper one at the end of the period. The current price again takes back a scheduled downgrade |
| `POST /api/billing/cancel` | Stops renewal; the plan lasts until the period ends |
| `POST /api/billing/resume` | Undoes a cancellation before the period ends |
| `POST /api/billing/portal` | A one-time link into the Stripe customer portal (payment methods, billing details, invoices) |
| `GET /api/billing/invoices` `?limit&starting_after` | The team's invoices, newest first, with tax, totals and links to Stripe's hosted page and PDF (#82) |
| `GET /api/billing/invoices/upcoming` | The next invoice so far, and with overage projected to the period's end; `data: null` on Free or when the plan ends with the period (#82) |

Checkout and plan changes take an `Idempotency-Key` header: a retried request with the same key
gets the same checkout session or plan change from Stripe, never a second one. Stripe sends the
customer back to `/billing/success` or `/billing/cancelled` (`billing.returnPath` in
config/mapshq.ts) until the dashboard's billing page (#123) takes over.

A monthly price is billed with its monthly overage prices. Stripe bills every price on a
subscription on one interval, so yearly prices carry no overage prices: usage past a yearly plan's
allowance is not billed until yearly overage prices are added to `config/saas.ts`.

## Invoices and tax (#82)

Invoices are the Stripe customer's that pays for the team: the payer of its latest subscription,
so a team back on Free still lists what it paid. Drafts are left out. Pages are 1 to 100 invoices
(default 24); pass the last id as `starting_after` for the next page while `has_more` is true.
Amounts are in cents.

The upcoming invoice is Stripe's preview of the subscription's next invoice: the renewal and the
overage reported so far (#79 reports each closed day), after tax. `overage` adds MapsHQ's own
projection per meter at this month's daily rate, and `estimated_total` is the preview with the
reported overage replaced by the projected overage. A yearly price bills no overage, so its
`overage` is empty.

**Tax.** Every paid plan's Stripe product carries the tax code `txcd_10103001` (software as a
service, business use), set by `buddy stripe:setup`. Checkout collects tax ids, and the customer
portal lets customers change their email, name, address and tax ids, which a reverse-charge
invoice needs. Tax is charged once `billing.automaticTax` is on in config/mapshq.ts, which waits
for the tax registrations and Stripe Tax set-up in [Setting up Stripe](#setting-up-stripe).

**Receipts and invoice emails** are Stripe's: Settings, Customer emails, "Successful payments"
and "Finalized invoices". Invoices show the account's legal name, address and tax ids from
Settings, Business details and Settings, Tax.

## Webhooks (#78)

Stripe's webhook is the framework's `POST /webhooks/payments`. It verifies the signature
(`STRIPE_WEBHOOK_SECRET`), answers a repeated event once, and writes the subscription's current
state, read from Stripe, to its row for every subscription, checkout and invoice event, so late or
reordered deliveries cannot move it backwards. MapsHQ then (`app/Billing/webhooks.ts`):

- emits `subscription:updated` for each created or changed subscription, and drops the team's
  cached entitlements, so the new allowance applies on the next request;
- on a failed renewal emits `payment:failed` and emails the team's owners and billing members on
  the first failure and when Stripe stops retrying.

A handler that fails answers 500 and Stripe retries the delivery.

**Dunning** is Stripe's retry schedule (Billing settings, "Manage failed payments"). While Stripe
retries, the subscription is `past_due` and the team keeps its plan (`pastDueEntitles` in
config/saas.ts). When the retries run out Stripe cancels the subscription and the team is on
Free; its keys keep working within Free's limits.

`ReconcileSubscriptionsJob` runs daily: it re-reads every live subscription from Stripe and adopts
subscriptions created in the last three days that have no row, repairing whatever a lost webhook
left stale.

## Setting up Stripe

1. `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and `STRIPE_WEBHOOK_SECRET` in
   `.env.production`, encrypted.
2. `./buddy stripe:setup` creates the products, prices (by lookup key), billing meters and the
   customer portal configuration from `config/saas.ts`.
3. A webhook endpoint at `https://mapshq.org/webhooks/payments` for `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`.
4. Smart Retries and the end-of-retries action (cancel the subscription) under "Manage failed
   payments".
5. The legal entity on invoices: Settings, Business details (legal name, address, support email)
   and the account's tax ids under Settings, Tax.
6. Customer emails: turn on "Successful payments" (receipts) and "Finalized invoices".
7. Tax, once the business is registered where it must charge it: add the registrations in Stripe
   Tax, then set `billing.automaticTax: true` in config/mapshq.ts. Until then checkout and
   invoices carry no tax lines.

`stripe:setup` is safe to re-run: it reuses what exists, updates a product whose tax code changed
and the portal configuration when `config/saas.ts` changes.

Tested in `tests/feature/billing/subscriptions.test.ts` and `invoices.test.ts` against a Stripe stand-in
(`tests/fixtures/stripe.ts`) that the framework's Stripe SDK is pointed at.
