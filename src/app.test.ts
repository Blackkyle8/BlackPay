import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import * as accounts from './core/accounts.ts'
import { handleProviderEvent } from './core/events.ts'
import { balance } from './core/ledger.ts'
import { buildPayouts, decidePayout } from './core/payouts.ts'
import { addPeriod } from './core/period.ts'
import { renewDue } from './core/subscriptions.ts'
import { assertPublicUrl, deliver, sign } from './core/webhooks.ts'
import { connect, one, rows } from './db.ts'
import { server } from './http/server.ts'
import { migrate } from './migrate.ts'
import { FakeProvider } from './providers/fake.ts'
import { StripeProvider } from './providers/stripe.ts'

const db = connect(process.env.DATABASE_URL!)
const provider = new FakeProvider()
let clock = new Date('2027-01-31T12:00:00Z')
const ctx = { db, provider, now: () => clock }
const DAY = 86_400_000
const forward = (days: number) => { clock = new Date(clock.getTime() + days * DAY) }
let base = ''
let app: ReturnType<typeof server>
let sellerId = ''
let adminId = ''
let apiKey = ''
let signing = ''

before(async () => {
  await db.query('drop schema public cascade; create schema public')
  await migrate(db)
  await migrate(db)
  app = server(ctx, { publicUrl: 'http://local.test' })
  await new Promise<void>((done) => app.listen(0, done))
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`
})
after(async () => { app.close(); await db.end() })

/** A tiny browser: keeps the session cookie and fills in the CSRF token. */
function browser() {
  let cookie = ''
  let token = ''
  const go = async (path: string, fields?: Record<string, string>) => {
    const response = await fetch(base + path, {
      method: fields ? 'POST' : 'GET', redirect: 'manual', headers: { cookie },
      body: fields ? new URLSearchParams({ csrf: token, ...fields }) : undefined,
    })
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
    const text = await response.text()
    token = text.match(/name="csrf" value="([^"]+)"/)?.[1] ?? token
    return { status: response.status, location: response.headers.get('location'), text }
  }
  return go
}

const call = async (path: string, body?: unknown, key = apiKey, headers: Record<string, string> = {}) => {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${key}`, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as any }
}

async function buy(priceId: string, email = 'buyer@example.com', country = 'KR') {
  const made = await call('/v1/checkouts', { price_id: priceId, custom: { user: 'u1' } })
  assert.equal(made.status, 201)
  const path = `/checkout/${made.body.id}`
  const go = browser()
  assert.equal((await go(path)).status, 200)
  assert.match((await go(path, { email, country })).text, /시험 결제하기/)
  assert.equal((await go(`${path}/test-pay`, {})).location, `${path}/done`)
  const done = await go(`${path}/done`)
  assert.match(done.text, /라이선스 키/)
  return (await one(db, 'select * from orders where checkout_id = $1', [made.body.id]))!
}

const ledgerSum = async () => (await one(db, 'select coalesce(sum(amount_cents),0) as s from ledger_entries'))!.s

test('a seller applies, is approved by an admin and makes a key', async () => {
  const seller = browser()
  await seller('/signup', { email: 'seller@example.com', password: 'a long password' })
  await seller('/dashboard')
  await seller('/dashboard/apply', { name: '가게 <script>', website: 'https://shop.example', description: 'SaaS' })
  assert.match((await seller('/dashboard')).text, /심사 중/)
  assert.equal((await seller('/dashboard/products')).location, '/dashboard')
  assert.equal((await seller('/admin')).status, 404)

  const boss = browser()
  await boss('/signup', { email: 'boss@example.com', password: 'a long password' })
  adminId = (await one(db, `update users set is_admin = true where email = 'boss@example.com' returning id`))!.id
  const listing = await boss('/admin')
  assert.ok(listing.text.includes('가게 &#60;script&#62;') && !listing.text.includes('가게 <script>'))
  sellerId = (await one(db, 'select id from sellers'))!.id
  await boss(`/admin/sellers/${sellerId}`, { status: 'approved' })

  await seller('/dashboard')
  const made = await seller('/dashboard/developers/key', { name: 'live' })
  apiKey = made.text.match(/bp_[\w-]+/)![0]
  assert.equal((await call('/v1/orders')).status, 200)
  assert.equal((await call('/v1/orders', undefined, 'bp_wrong')).status, 401)
})

test('a signed-in POST without the CSRF token is refused', async () => {
  const go = browser()
  await go('/login', { email: 'seller@example.com', password: 'a long password' })
  assert.equal((await go('/dashboard/apply', { csrf: 'nope', name: 'x' })).status, 403)
})

test('one payment makes one order, a balanced ledger and webhooks', async () => {
  signing = await accounts.addEndpoint(db, sellerId, 'https://shop.example/hook', async () => {})
  const product = await call('/v1/products', { name: '도구', amount: 5000 })
  const order = await buy(product.body.priceId)
  assert.deepEqual([order.subtotal_cents, order.tax_cents, order.total_cents, order.fee_cents], [5000, 500, 5500, 435])
  assert.equal(await ledgerSum(), 0)
  // New seller: 4108 held 30 days, 457 reserved.
  assert.deepEqual(await balance(db, sellerId, clock), { available: 0, held: 4108, reserve: 457 })
  const { completePayment } = await import('./core/sales.ts')
  await completePayment(ctx, order.provider_payment_id)
  assert.equal((await rows(db, 'select 1 from orders')).length, 1)

  const sent: { body: string; headers: Record<string, string> }[] = []
  await deliver(db, async (_url, body, headers) => { sent.push({ body, headers }); return 200 }, new Date(Date.now() + 1000))
  assert.ok(sent.some((s) => s.headers['X-Event-Name'] === 'order_created'))
  assert.equal(sent[0].headers['X-Signature'], sign(sent[0].body, signing))
  assert.equal((await call('/v1/licenses/validate', { key: order.license_key })).body.valid, true)
})

test('a failed webhook is retried later, not at once', async () => {
  await buy((await call('/v1/products', { name: '둘', amount: 1000 })).body.priceId, 'two@example.com')
  let calls = 0
  const fail = async () => { calls++; return 500 }
  const soon = new Date(Date.now() + 1000)
  await deliver(db, fail, soon)
  const first = calls
  assert.ok(first > 0)
  await deliver(db, fail, soon)
  assert.equal(calls, first)
  await deliver(db, fail, new Date(soon.getTime() + 2 * 60_000))
  assert.equal(calls, first * 2)
})

test('a refund returns tax in proportion, keeps the fee and happens once per key', async () => {
  const order = await buy((await call('/v1/products', { name: '셋', amount: 2000 })).body.priceId, 'three@example.com')
  const half = () => call(`/v1/orders/${order.id}/refund`, { amount: 1100 }, apiKey, { 'idempotency-key': 'r1' })
  assert.equal((await half()).body.status, 'partially_refunded')
  assert.equal((await half()).body.refunded_amount, 1100)
  const rest = await call(`/v1/orders/${order.id}/refund`, {}, apiKey, { 'idempotency-key': 'r2' })
  assert.deepEqual([rest.body.status, rest.body.refunded_amount], ['refunded', 2200])
  assert.equal((await call(`/v1/orders/${order.id}/refund`, { amount: 1 }, apiKey, { 'idempotency-key': 'r3' })).status, 400)
  const tax = await one(db, `select sum(amount_cents) as s from ledger_entries where order_id = $1 and account = 'tax_payable'`, [order.id])
  assert.equal(tax!.s, 0)
  assert.equal(await ledgerSum(), 0)
})

test('a subscription renews once per period, retries a declined card and expires', async () => {
  const product = await call('/v1/products', { name: '구독', amount: 1000, interval: 'month' })
  const order = await buy(product.body.priceId, 'sub@example.com')
  const sub = () => one(db, 'select * from subscriptions where id = $1', [order.subscription_id])
  assert.equal((await sub())!.current_period_end.toISOString().slice(0, 10), '2027-02-28')
  forward(29)
  await Promise.all([renewDue(ctx), renewDue(ctx)])
  await renewDue(ctx)
  const count = async () => (await rows(db, 'select 1 from orders where subscription_id = $1', [order.subscription_id])).length
  assert.equal(await count(), 2)
  assert.equal((await sub())!.current_period_end.toISOString().slice(0, 10), '2027-03-31')

  provider.decline = true
  forward(32)
  for (let attempt = 1; attempt <= 3; attempt++) {
    await renewDue(ctx)
    assert.equal((await sub())!.status, attempt < 3 ? 'past_due' : 'expired')
    forward(3.1)
  }
  provider.decline = false
  await renewDue(ctx)
  assert.equal(await count(), 2)
  assert.equal(await ledgerSum(), 0)
})

test('a buyer can cancel and resume from the portal, and only their own', async () => {
  clock = new Date('2027-06-01T00:00:00Z')
  const product = await call('/v1/products', { name: '연간', amount: 9000, interval: 'year' })
  const order = await buy(product.body.priceId, 'portal@example.com')
  const go = browser()
  const link = (await go('/portal', { email: 'portal@example.com' })).text.match(/\/portal\/portal_[\w-]+/)![0]
  const status = async () => (await one(db, 'select status from subscriptions where id = $1', [order.subscription_id]))!.status
  await go(`${link}/subscriptions/${order.subscription_id}/cancel`, {})
  assert.equal(await status(), 'cancelled')
  await go(`${link}/subscriptions/${order.subscription_id}/resume`, {})
  assert.equal(await status(), 'active')
  const other = (await go('/portal', { email: 'buyer@example.com' })).text.match(/\/portal\/portal_[\w-]+/)![0]
  assert.equal((await go(`${other}/subscriptions/${order.subscription_id}/cancel`, {})).status, 404)
})

test('a dispute takes the money and the fee back once, and a win returns the money only', async () => {
  const order = await buy((await call('/v1/products', { name: '넷', amount: 3000 })).body.priceId, 'four@example.com', 'US')
  const before_ = await balance(db, sellerId, clock)
  const opened = { id: 'evt_1', type: 'dispute.opened' as const, disputeId: 'dp_1', paymentId: order.provider_payment_id, amountCents: 3000 }
  await handleProviderEvent(ctx, opened)
  await handleProviderEvent(ctx, opened)
  assert.equal((await balance(db, sellerId, clock)).available, before_.available - 4500)
  await handleProviderEvent(ctx, { id: 'evt_2', type: 'dispute.closed', disputeId: 'dp_1', won: true })
  assert.equal((await balance(db, sellerId, clock)).available, before_.available - 1500)
  assert.equal(await ledgerSum(), 0)
  await assert.rejects(handleProviderEvent(ctx, { ...opened, id: 'evt_3', disputeId: 'dp_2', paymentId: 'nope' }))
})

test('a payout is prepared once, and a failed one gives the money back', async () => {
  forward(200)
  const due = (await balance(db, sellerId, clock)).available
  assert.ok(due >= 5000, String(due))
  const [payout] = await buildPayouts(ctx)
  assert.equal(payout.amount_cents, due)
  assert.equal((await buildPayouts(ctx)).length, 0)
  await decidePayout(ctx, payout.id, false, 'bank refused', adminId)
  assert.equal((await balance(db, sellerId, clock)).available, due)
  const [again] = await buildPayouts(ctx)
  await decidePayout(ctx, again.id, true, 'wire-1', adminId)
  assert.equal((await balance(db, sellerId, clock)).available, 0)
  await assert.rejects(decidePayout(ctx, again.id, true, 'wire-1', adminId))
  assert.equal(await ledgerSum(), 0)
})

test('ledger rows cannot be changed or left unbalanced', async () => {
  await assert.rejects(db.query('update ledger_entries set amount_cents = 0'))
  await assert.rejects(db.query(`insert into ledger_entries (txn, account, amount_cents, memo) values (gen_random_uuid(), 'cash', 1, 'x')`))
})

test('another seller cannot see or refund these orders', async () => {
  const userId = await accounts.signUp(db, 'other@example.com', 'a long password')
  const id = await accounts.applySeller(db, userId, { name: '다른 곳', website: 'https://other.example', description: 'x' })
  await accounts.reviewSeller(db, id, 'approved', '', adminId)
  const key = await accounts.createApiKey(db, id, 'k')
  const order = (await one(db, 'select id from orders limit 1'))!
  assert.equal((await call(`/v1/orders/${order.id}`, undefined, key)).status, 404)
  assert.equal((await call(`/v1/orders/${order.id}/refund`, {}, key, { 'idempotency-key': 'x' })).status, 404)
  await accounts.reviewSeller(db, id, 'suspended', 'test', adminId)
  assert.equal((await call('/v1/orders', undefined, key)).status, 401)
})

test('webhooks cannot point at our own network', async () => {
  for (const url of ['http://example.com', 'https://127.0.0.1/', 'https://10.0.0.8/', 'https://169.254.169.254/', 'https://[::1]/', 'https://localhost/'])
    await assert.rejects(assertPublicUrl(url), url)
})

test('Stripe webhooks need a fresh, correct signature', () => {
  const stripe = new StripeProvider('sk_test_x', 'whsec_x')
  const body = JSON.stringify({ id: 'evt', type: 'payment_intent.succeeded', data: { object: { id: 'pi_1' } } })
  const at = 1_800_000_000
  const header = `t=${at},v1=${createHmac('sha256', 'whsec_x').update(`${at}.${body}`).digest('hex')}`
  assert.deepEqual(stripe.parseWebhook(body, header, at * 1000), { id: 'evt', type: 'payment.succeeded', paymentId: 'pi_1' })
  assert.throws(() => stripe.parseWebhook(body + ' ', header, at * 1000))
  assert.throws(() => stripe.parseWebhook(body, header, (at + 3600) * 1000))
})

test('a month-end subscription keeps its day', () => {
  const next = addPeriod(new Date('2027-01-31T00:00:00Z'), 'month', 31)
  assert.equal(next.toISOString().slice(0, 10), '2027-02-28')
  assert.equal(addPeriod(next, 'month', 31).toISOString().slice(0, 10), '2027-03-31')
})
