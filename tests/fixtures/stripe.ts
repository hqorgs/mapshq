import type { Server } from 'bun'
import { createHmac } from 'node:crypto'
import { config } from '@stacksjs/config'
import { stripe } from '@stacksjs/payments'

/**
 * A Stripe account in memory, served over HTTP, for billing feature tests
 * (#77, #78). The framework's real Stripe SDK is pointed at it, so checkout,
 * plan changes, the portal and subscription sync run the same code they run
 * against Stripe; only the far end is this.
 *
 * Covers what MapsHQ's billing calls: customers, prices (from config/saas.ts
 * plans, by lookup key), checkout sessions (completed with
 * `completeCheckout`), subscriptions, subscription schedules (applied with
 * `applySchedule`), portal sessions, invoices (`addInvoice`) and the next
 * invoice's preview (set in `previews`). Requests repeated with the same
 * Idempotency-Key get the first answer back, as Stripe does. `signedEvent`
 * builds a webhook delivery signed with the configured secret.
 */

export const WEBHOOK_SECRET = 'whsec_mapshq_test'

type Obj = Record<string, any>

export interface FakeStripe {
  customers: Map<string, Obj>
  sessions: Map<string, Obj>
  subscriptions: Map<string, Obj>
  schedules: Map<string, Obj>
  prices: Map<string, Obj>
  /** Finalized and draft invoices, newest last; add with `addInvoice`. */
  invoices: Map<string, Obj>
  /** What the next invoice previews as, per subscription id: set by tests. */
  previews: Map<string, Obj>
  /** Card payment methods, by id; attach one with `attachCard`. */
  paymentMethods: Map<string, Obj>
  /** Every API request: method, path and decoded body. */
  requests: Array<{ method: string, path: string, body: Obj, idempotencyKey: string | null }>
  /** Turn a checkout session into an active (or other status) subscription, as paying does. */
  completeCheckout: (sessionId: string, status?: string) => Obj
  /** Apply a schedule's next phase now, as Stripe does at the period's end. */
  applySchedule: (subscriptionId: string) => Obj
  /** A webhook delivery about `object`, signed with WEBHOOK_SECRET. */
  signedEvent: (type: string, object: Obj) => { body: string, headers: Record<string, string>, id: string }
  /** An invoice for `customer`, as Stripe lists it. */
  addInvoice: (customer: string, fields?: Obj) => Obj
  /** A card as the subscription's (and the customer's) default payment method. */
  attachCard: (subscriptionId: string, card?: Partial<{ brand: string, last4: string, exp_month: number, exp_year: number }>) => Obj
  /** Mark the subscription past due with an open invoice Stripe will retry at `nextAttempt`. */
  failPayment: (subscriptionId: string, nextAttempt?: number) => Obj
  stop: () => void
}

/** `a[b][0][c]=1` form encoding, as the SDK sends it, back into objects and arrays. */
function decode(params: URLSearchParams): Obj {
  const root: Obj = {}
  for (const [key, value] of params) {
    const parts = key.replace(/\]/g, '').split('[')
    let node: any = root
    parts.forEach((part, i) => {
      const last = i === parts.length - 1
      const nextIsIndex = !last && /^\d*$/.test(parts[i + 1]!)
      const slot = part === '' ? node.length : part
      if (last)
        node[slot] = value
      else
        node = node[slot] ??= nextIsIndex ? [] : {}
    })
  }
  return root
}

const list = (data: Obj[], url: string): Obj => ({ object: 'list', data, has_more: false, url })
const now = (): number => Math.floor(Date.now() / 1000)
const PERIOD = 30 * 86_400

type Plan = { key: string, pricing: Array<{ key: string, price: number, interval?: string, currency: string, meter?: string }> }

export function startFakeStripe(): FakeStripe {
  let seq = 0
  const id = (prefix: string): string => `${prefix}_${++seq}`
  const state: Omit<FakeStripe, 'completeCheckout' | 'applySchedule' | 'signedEvent' | 'addInvoice' | 'attachCard' | 'failPayment' | 'stop'> = {
    customers: new Map(),
    sessions: new Map(),
    subscriptions: new Map(),
    schedules: new Map(),
    prices: new Map(),
    invoices: new Map(),
    previews: new Map(),
    paymentMethods: new Map(),
    requests: [],
  }
  for (const plan of (config.saas as unknown as { plans: Plan[] }).plans) {
    for (const p of plan.pricing ?? []) {
      state.prices.set(`price_${p.key}`, {
        id: `price_${p.key}`,
        object: 'price',
        lookup_key: p.key,
        currency: p.currency,
        unit_amount: p.meter ? null : Math.round(p.price),
        unit_amount_decimal: String(p.price),
        recurring: { interval: p.interval ?? 'month', usage_type: p.meter ? 'metered' : 'licensed', meter: p.meter ? `mtr_${p.meter}` : null },
      })
    }
  }
  const priceById = (priceId: string): Obj => {
    const price = state.prices.get(priceId)
    if (!price)
      throw new Error(`No such price: ${priceId}`)
    return price
  }
  const item = (subscriptionId: string, priceId: string, quantity?: unknown, itemId?: string): Obj => ({
    id: itemId ?? id('si'),
    object: 'subscription_item',
    subscription: subscriptionId,
    price: priceById(priceId),
    ...(quantity === undefined ? {} : { quantity: Number(quantity) }),
    current_period_start: now(),
    current_period_end: now() + PERIOD,
  })
  const idempotent = new Map<string, Response>()

  function route(method: string, path: string, body: Obj, query: Obj): Obj | null {
    const [, , resource, objectId, action] = path.split('/') // '', 'v1', resource, id, action
    if (resource === 'customers') {
      if (method === 'POST' && !objectId) {
        const customer = { id: id('cus'), object: 'customer', email: body.email ?? null, name: body.name ?? null, metadata: body.metadata ?? {}, invoice_settings: {} }
        state.customers.set(customer.id, customer)
        return customer
      }
      const customer = objectId ? state.customers.get(objectId) : undefined
      if (!customer)
        return null
      if (action === 'tax_ids') {
        const taxIdId = path.split('/')[5]
        customer.tax_ids ??= []
        if (method === 'GET' && !taxIdId)
          return list(customer.tax_ids, `/v1/customers/${customer.id}/tax_ids`)
        if (method === 'POST' && !taxIdId) {
          if (!/^[a-z]{2}_[a-z_]+$/.test(String(body.type)) || !String(body.value ?? '').trim())
            throw Object.assign(new Error('Invalid value for tax_id'), { status: 400 })
          const taxId = { id: id('txi'), object: 'tax_id', customer: customer.id, type: body.type, value: body.value }
          customer.tax_ids.push(taxId)
          return taxId
        }
        if (method === 'DELETE' && taxIdId) {
          customer.tax_ids = customer.tax_ids.filter((t: Obj) => t.id !== taxIdId)
          return { id: taxIdId, object: 'tax_id', deleted: true }
        }
      }
      // Customer balance credits and debits (SLA credits, #197): a negative amount is owed to the customer.
      if (action === 'balance_transactions') {
        customer.balance_transactions ??= []
        if (method === 'GET')
          return list(customer.balance_transactions, `/v1/customers/${customer.id}/balance_transactions`)
        if (method === 'POST') {
          const amount = Number(body.amount)
          if (!Number.isInteger(amount) || amount === 0 || !body.currency)
            throw Object.assign(new Error('Invalid balance transaction'), { status: 400 })
          customer.balance = Number(customer.balance ?? 0) + amount
          const txn = { id: id('cbtxn'), object: 'customer_balance_transaction', customer: customer.id, amount, currency: body.currency, description: body.description ?? null, metadata: body.metadata ?? {}, ending_balance: customer.balance, type: 'adjustment' }
          customer.balance_transactions.push(txn)
          return txn
        }
      }
      if (method === 'POST' && !action) {
        if (body.name !== undefined)
          customer.name = body.name
        if (body.address !== undefined)
          customer.address = { line2: null, state: null, ...body.address }
        return customer
      }
      if (method === 'GET' && !action) {
        const expand: string[] = Object.values(query.expand ?? {})
        return {
          ...customer,
          ...(expand.includes('tax_ids') ? { tax_ids: list(customer.tax_ids ?? [], `/v1/customers/${customer.id}/tax_ids`) } : { tax_ids: undefined }),
          invoice_settings: {
            ...customer.invoice_settings,
            default_payment_method: expand.includes('invoice_settings.default_payment_method') ? (state.paymentMethods.get(customer.invoice_settings?.default_payment_method) ?? null) : customer.invoice_settings?.default_payment_method ?? null,
          },
        }
      }
    }
    if (resource === 'prices' && method === 'GET') {
      const keys: string[] = Object.values(query.lookup_keys ?? {})
      return list([...state.prices.values()].filter(p => keys.includes(p.lookup_key)), '/v1/prices')
    }
    if (resource === 'checkout' && objectId === 'sessions' && method === 'POST') {
      const session = { id: id('cs_test'), object: 'checkout.session', url: `https://checkout.stripe.test/c/${seq}`, expires_at: now() + 86_400, status: 'open', subscription: null, ...body }
      state.sessions.set(session.id, session)
      return session
    }
    if (resource === 'subscriptions') {
      if (method === 'GET' && !objectId)
        return list([...state.subscriptions.values()], '/v1/subscriptions')
      const sub = objectId ? state.subscriptions.get(objectId) : undefined
      if (!sub)
        return null
      if (method === 'GET') {
        const expand: string[] = Object.values(query.expand ?? {})
        return {
          ...sub,
          default_payment_method: expand.includes('default_payment_method') ? (state.paymentMethods.get(sub.default_payment_method) ?? null) : sub.default_payment_method ?? null,
          latest_invoice: expand.includes('latest_invoice') ? (state.invoices.get(sub.latest_invoice) ?? null) : sub.latest_invoice ?? null,
        }
      }
      if (method === 'POST') {
        if (body.items) {
          const items: Obj[] = []
          for (const change of Object.values(body.items) as Obj[]) {
            if (change.deleted === 'true')
              continue
            const existing = sub.items.data.find((i: Obj) => i.id === change.id)
            items.push(item(sub.id, change.price ?? existing.price.id, change.quantity ?? existing?.quantity, existing?.id))
          }
          sub.items.data = items
        }
        if (body.cancel_at_period_end !== undefined)
          sub.cancel_at_period_end = body.cancel_at_period_end === 'true'
        // A trial moved (or ended with 'now'), as Stripe applies it.
        if (body.trial_end !== undefined) {
          const end = body.trial_end === 'now' ? now() : Number(body.trial_end)
          sub.trial_end = end
          sub.status = end > now() ? 'trialing' : 'active'
        }
        return sub
      }
    }
    if (resource === 'subscription_schedules') {
      if (method === 'POST' && !objectId) {
        const sub = state.subscriptions.get(body.from_subscription)!
        const schedule = { id: id('sub_sched'), object: 'subscription_schedule', subscription: sub.id, end_behavior: 'release', phases: [{ start_date: sub.items.data[0].current_period_start, end_date: sub.items.data[0].current_period_end, items: sub.items.data.map((i: Obj) => ({ price: i.price.id, ...(i.quantity === undefined ? {} : { quantity: i.quantity }) })) }] }
        state.schedules.set(schedule.id, schedule)
        sub.schedule = schedule.id
        return schedule
      }
      const schedule = objectId ? state.schedules.get(objectId) : undefined
      if (!schedule)
        return null
      if (method === 'GET') {
        if (!Object.values(query.expand ?? {}).includes('phases.items.price'))
          return schedule
        return { ...schedule, phases: schedule.phases.map((phase: Obj) => ({ ...phase, items: phase.items.map((i: Obj) => ({ ...i, price: priceById(i.price) })) })) }
      }
      if (method === 'POST' && action === 'release') {
        state.schedules.delete(schedule.id)
        state.subscriptions.get(schedule.subscription)!.schedule = null
        return { ...schedule, status: 'released' }
      }
      if (method === 'POST') {
        schedule.phases = (Object.values(body.phases ?? {}) as Obj[]).map(phase => ({
          start_date: Number(phase.start_date),
          end_date: phase.end_date ? Number(phase.end_date) : Number(phase.start_date) + PERIOD,
          items: (Object.values(phase.items) as Obj[]).map(i => ({ price: i.price, ...(i.quantity === undefined ? {} : { quantity: Number(i.quantity) }) })),
        }))
        return schedule
      }
    }
    if (resource === 'invoices') {
      if (method === 'GET' && !objectId) {
        const all = [...state.invoices.values()].filter(i => i.customer === query.customer).reverse()
        const from = query.starting_after ? all.findIndex(i => i.id === query.starting_after) + 1 : 0
        const limit = Number(query.limit ?? 10)
        return { ...list(all.slice(from, from + limit), '/v1/invoices'), has_more: from + limit < all.length }
      }
      if (method === 'POST' && objectId === 'create_preview') {
        const preview = state.previews.get(body.subscription)
        if (!preview)
          return null
        return { object: 'invoice', id: null, customer: body.customer, subscription: body.subscription, ...preview }
      }
    }
    if (resource === 'billing_portal') {
      if (objectId === 'configurations' && method === 'GET')
        return list([], '/v1/billing_portal/configurations')
      if (objectId === 'sessions' && method === 'POST')
        return { id: id('bps'), object: 'billing_portal.session', customer: body.customer, return_url: body.return_url ?? null, url: `https://billing.stripe.test/p/session/${seq}` }
    }
    return null
  }

  const server: Server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const raw = request.method === 'GET' ? '' : await request.text()
      const body = decode(new URLSearchParams(raw))
      const query = decode(url.searchParams)
      const key = request.headers.get('Idempotency-Key')
      state.requests.push({ method: request.method, path: url.pathname, body, idempotencyKey: key })
      const replayKey = key ? `${request.method} ${url.pathname} ${key}` : null
      if (replayKey && idempotent.has(replayKey))
        return idempotent.get(replayKey)!.clone()
      let found: Obj | null
      try {
        found = route(request.method, url.pathname, body, query)
      }
      catch (error) {
        const status = (error as { status?: number }).status ?? 500
        return Response.json({ error: { type: 'invalid_request_error', message: (error as Error).message } }, { status })
      }
      const response = found
        ? Response.json(found)
        : Response.json({ error: { type: 'invalid_request_error', message: `No such object or route: ${request.method} ${url.pathname}` } }, { status: 404 })
      if (replayKey && found)
        idempotent.set(replayKey, response.clone())
      return response
    },
  })

  // Point the framework's Stripe SDK here.
  const sdk = (stripe.customers as unknown as { _stripe: { _setApiField: (k: string, v: unknown) => void } })._stripe
  sdk._setApiField('host', '127.0.0.1')
  sdk._setApiField('port', server.port)
  sdk._setApiField('protocol', 'http')
  const payment = (config as unknown as { payment: { stripe: Record<string, unknown> } }).payment
  const secretBefore = payment.stripe.webhookSecret
  payment.stripe.webhookSecret = WEBHOOK_SECRET

  return {
    ...state,
    completeCheckout(sessionId, status = 'active') {
      const session = state.sessions.get(sessionId)!
      const subId = id('sub')
      const lines = Object.values(session.line_items ?? {}) as Obj[]
      const sub: Obj = {
        id: subId,
        object: 'subscription',
        customer: session.customer,
        status,
        metadata: session.subscription_data?.metadata ?? {},
        cancel_at_period_end: false,
        cancel_at: null,
        ended_at: null,
        trial_end: null,
        schedule: null,
        items: { object: 'list', data: lines.map(line => item(subId, line.price, line.quantity)) },
      }
      state.subscriptions.set(subId, sub)
      Object.assign(session, { status: 'complete', subscription: subId })
      return sub
    },
    applySchedule(subscriptionId) {
      const sub = state.subscriptions.get(subscriptionId)!
      const schedule = state.schedules.get(sub.schedule)!
      const next = schedule.phases[1]
      sub.items.data = next.items.map((i: Obj) => item(sub.id, i.price, i.quantity))
      state.schedules.delete(schedule.id)
      sub.schedule = null
      return sub
    },
    signedEvent(type, object) {
      // Unique across fakes, as Stripe's are: applied events are remembered
      // for the whole process, so a repeated id would read as a replay.
      const eventId = `evt_${crypto.randomUUID().replace(/-/g, '')}`
      const body = JSON.stringify({ id: eventId, object: 'event', type, created: now(), api_version: null, livemode: false, data: { object } })
      const timestamp = now()
      const signature = createHmac('sha256', WEBHOOK_SECRET).update(`${timestamp}.${body}`).digest('hex')
      return { body, headers: { 'Stripe-Signature': `t=${timestamp},v1=${signature}`, 'Content-Type': 'application/json' }, id: eventId }
    },
    addInvoice(customer, fields = {}) {
      const invoiceId = id('in')
      const invoice = {
        id: invoiceId,
        object: 'invoice',
        customer,
        number: `MAPSHQ-${String(seq).padStart(4, '0')}`,
        status: 'paid',
        created: now(),
        period_start: now() - PERIOD,
        period_end: now(),
        currency: 'usd',
        subtotal: 2900,
        total_taxes: [],
        total: 2900,
        amount_due: 2900,
        amount_paid: 2900,
        hosted_invoice_url: `https://invoice.stripe.test/i/${invoiceId}`,
        invoice_pdf: `https://pay.stripe.test/invoice/${invoiceId}/pdf`,
        ...fields,
      }
      state.invoices.set(invoiceId, invoice)
      return invoice
    },
    attachCard(subscriptionId, card = {}) {
      const sub = state.subscriptions.get(subscriptionId)!
      const method = { id: id('pm'), object: 'payment_method', type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030, ...card } }
      state.paymentMethods.set(method.id, method)
      sub.default_payment_method = method.id
      const customer = state.customers.get(sub.customer)
      if (customer)
        customer.invoice_settings = { ...customer.invoice_settings, default_payment_method: method.id }
      return method
    },
    failPayment(subscriptionId, nextAttempt = now() + 3 * 86_400) {
      const sub = state.subscriptions.get(subscriptionId)!
      const invoice = this.addInvoice(sub.customer, { status: 'open', subscription: sub.id, amount_paid: 0, attempt_count: 1, next_payment_attempt: nextAttempt })
      sub.status = 'past_due'
      sub.latest_invoice = invoice.id
      return invoice
    },
    stop() {
      server.stop(true)
      sdk._setApiField('host', 'api.stripe.com')
      sdk._setApiField('port', '443')
      sdk._setApiField('protocol', 'https')
      payment.stripe.webhookSecret = secretBefore
    },
  }
}
