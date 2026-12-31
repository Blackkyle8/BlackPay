import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { connect as tcp } from 'node:net'
import type { AddressInfo } from 'node:net'
import * as accounts from './core/accounts.ts'
import { handleProviderEvent } from './core/events.ts'
import { balance } from './core/ledger.ts'
import { csv, taxOwed, taxReport } from './core/accounting.ts'
import { sendMail } from './core/mail.ts'
import { addFile, affiliateReport, broadcast, createAffiliate, createDiscount, saveStore } from './core/offers.ts'
import { addPrice, createProduct } from './core/accounts.ts'
import { completeTrial, startTrial } from './core/sales.ts'
import { changePlan, setCancelled, setPaused } from './core/subscriptions.ts'
import { refund } from './core/refunds.ts'
import { buildPayouts, decidePayout } from './core/payouts.ts'
import { reconcile } from './core/reconcile.ts'
import { completePayment, createCheckout, startPayment } from './core/sales.ts'
import { settlePendingRefunds } from './core/refunds.ts'
import { totpCode } from './core/security.ts'
import { reportTax } from './core/tax.ts'
import { addPeriod } from './core/period.ts'
import { noticeRenewals, renewDue } from './core/subscriptions.ts'
import { assertPublicUrl, deliver, sign } from './core/webhooks.ts'
import { claimSchema, connect, one, rows } from './db.ts'
import { clientIp } from './http/kit.ts'
import { server } from './http/server.ts'
import { migrate } from './migrate.ts'
import { FakeProvider } from './providers/fake.ts'
import { StripeProvider } from './providers/stripe.ts'

// These tests erase the public schema, so they only ever run against a local database.
if (!['127.0.0.1', 'localhost'].includes(new URL(process.env.DATABASE_URL!).hostname)) throw new Error('tests need a local database')
const db = connect(process.env.DATABASE_URL!)
const provider = new FakeProvider()
let clock = new Date('2027-01-31T12:00:00Z')
const ctx = { db, provider, now: () => clock, publicUrl: 'http://local.test' }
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
  app = server(ctx, { publicUrl: 'http://local.test', payoutKey: 'ab'.repeat(32), proxyHops: 1 })
  await new Promise<void>((done) => app.listen(0, done))
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`
})
after(async () => { app.close(); await db.end() })

/** A tiny browser: keeps the session cookie and fills in the CSRF token. */
let browsers = 0
function browser() {
  const address = `192.0.2.${++browsers % 250}-${browsers}`
  let cookie = ''
  let token = ''
  const go = async (path: string, fields?: Record<string, string>) => {
    const response = await fetch(base + path, {
      method: fields ? 'POST' : 'GET', redirect: 'manual', headers: { cookie, 'x-forwarded-for': address },
      body: fields ? new URLSearchParams({ csrf: token, ...fields }) : undefined,
    })
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
    const text = await response.text()
    token = text.match(/name="csrf" value="([^"]+)"/)?.[1] ?? token
    return { status: response.status, location: response.headers.get('location'), text }
  }
  return go
}

/** The code one step back, so the current one is still unused. The server refuses it once the
 *  next 30 second step begins, so near the end of a step this waits for the new one. */
async function previousCode(key: string) {
  const left = 30_000 - (Date.now() % 30_000)
  if (left < 3_000) await new Promise((done) => setTimeout(done, left))
  return totpCode(key, Math.floor(Date.now() / 30_000) - 1)
}

async function enable2fa(go: ReturnType<typeof browser>, email: string) {
  await db.query('update users set email_verified = true where email = $1', [email])
  const key = (await go('/dashboard/security')).text.match(/<code>([A-Z2-7]{32})<\/code>/)![1]
  await go('/dashboard/security', { password: 'a long password', code: await previousCode(key) })
  const { id } = (await one(db, 'select id from users where email = $1', [email]))!
  return { key, id }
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
  assert.match((await go(path, { email, country, postal: '10001', region: 'NY' })).text, /시험 결제하기/)
  assert.equal((await go(`${path}/test-pay`, {})).location, `${path}/done`)
  const done = await go(`${path}/done`)
  assert.match(done.text, /라이선스 키/)
  return (await one(db, 'select * from orders where checkout_id = $1', [made.body.id]))!
}

const ledgerSum = async () => (await one(db, 'select coalesce(sum(amount_cents),0) as s from ledger_entries'))!.s

test('a seller applies, is approved by an admin and makes a key', async () => {
  const seller = browser()
  await seller('/signup', { email: 'seller@example.com', password: 'a long password' })
  assert.match((await seller('/dashboard')).text, /메일을 확인해 주세요/)
  const mail = (await one(db, `select body from emails where recipient = 'seller@example.com' order by created_at desc`))!.body
  const verify = mail.match(/\/verify\/verify_[\w-]+/)![0]
  await seller(verify)
  assert.equal((await browser()(verify, { password: 'someone else' })).status, 401)
  await seller(verify, { password: 'a long password' })
  await seller('/dashboard')
  await seller('/dashboard/apply', { name: '가게 <script>', website: 'https://shop.example', description: 'SaaS' })
  assert.match((await seller('/dashboard')).text, /심사 중/)
  assert.equal((await seller('/dashboard/products')).location, '/dashboard')
  assert.equal((await seller('/admin')).status, 404)

  const boss = browser()
  await boss('/signup', { email: 'boss@example.com', password: 'a long password' })
  adminId = (await one(db, `update users set is_admin = true where email = 'boss@example.com' returning id`))!.id
  assert.equal((await boss('/admin')).location, '/dashboard/security')
  await enable2fa(boss, 'boss@example.com')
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
  assert.equal((await buildPayouts(ctx)).length, 0, 'no bank account yet')

  const seller = browser()
  await seller('/login', { email: 'seller@example.com', password: 'a long password' })
  await seller('/dashboard/payouts')
  const account = { holder: 'Kim', bank: 'Test Bank', number: '1234567890' }
  assert.equal((await seller('/dashboard/payouts/account', { ...account, code: '000000' })).status, 403, '2FA first')
  const { key } = await enable2fa(seller, 'seller@example.com')
  const wrongLogin = await browser()('/login', { email: 'seller@example.com', password: 'a long password' })
  assert.equal(wrongLogin.status, 401, 'login now needs a code')
  const now = totpCode(key, Math.floor(Date.now() / 30_000))
  assert.equal((await seller('/dashboard/payouts/account', { ...account, code: now })).status, 303)
  assert.equal((await seller('/dashboard/payouts/account', { ...account, code: now })).status, 401, 'a code works once')
  const stored = (await one(db, 'select payout_account from sellers where id = $1', [sellerId]))!.payout_account
  assert.ok(stored && !stored.includes('1234567890'))
  assert.match((await seller('/dashboard/payouts')).text, /끝자리 7890/)
  assert.equal((await buildPayouts(ctx)).length, 0, 'a changed account waits three days')
  forward(4)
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

test('two requests with one idempotency key make one checkout', async () => {
  const product = await call('/v1/products', { name: '동시', amount: 1500 })
  const body = { price_id: product.body.priceId }
  const count = async () => (await one(db, 'select count(*) as n from checkouts where price_id = $1', [product.body.priceId]))!.n
  const both = await Promise.all([1, 2].map(() => call('/v1/checkouts', body, apiKey, { 'idempotency-key': 'same' })))
  assert.ok(both.some((r) => r.status === 201))
  assert.equal(await count(), 1)
  assert.equal((await call('/v1/checkouts', body, apiKey, { 'idempotency-key': 'same' })).status, 200)
  assert.equal((await call('/v1/checkouts', { price_id: 'x' }, apiKey, { 'idempotency-key': 'same' })).status, 422)
})

test('payments started at once cannot pass the new seller cap', async () => {
  const userId = await accounts.signUp(db, 'new@example.com', 'a long password')
  const id = await accounts.applySeller(db, userId, { name: '새 곳', website: 'https://new.example', description: 'x' })
  await accounts.reviewSeller(db, id, 'approved', '', adminId)
  await db.query('update sellers set approved_at = $2 where id = $1', [id, clock])
  const product = await accounts.createProduct(db, id, { name: '큰 것', amountCents: 600_000 })
  const made = await Promise.all([1, 2, 3].map(() => createCheckout(ctx, id, { priceId: product.priceId })))
  const started = await Promise.allSettled(made.map((c, i) => startPayment(ctx, c.id, { email: `c${i}@example.com`, country: 'US', postal: '10001', region: 'NY' })))
  assert.equal(started.filter((r) => r.status === 'fulfilled').length, 1)
})

test('a refund made at the provider is booked once, and tax records follow', async () => {
  const order = await buy((await call('/v1/products', { name: '대시', amount: 4000 })).body.priceId, 'dash@example.com')
  const event = { type: 'refund.created' as const, refundId: 're_dash', paymentId: order.provider_payment_id, amountCents: 1100 }
  await reportTax(ctx)
  await handleProviderEvent(ctx, { id: 'evt_r1', ...event })
  await handleProviderEvent(ctx, { id: 'evt_r2', ...event })
  assert.equal((await one(db, 'select refunded_cents from orders where id = $1', [order.id]))!.refunded_cents, 1100)
  await reportTax(ctx)
  await reportTax(ctx)
  assert.equal(provider.taxRecords.filter((r) => r === `sale:${order.provider_payment_id}`).length, 1)
  assert.equal(provider.taxRecords.filter((r) => r.endsWith(':100')).length >= 1, true)
  assert.equal(await ledgerSum(), 0)
})

test('a renewal that charged and then crashed is not charged again', async () => {
  const order = await buy((await call('/v1/products', { name: '충돌', amount: 2000, interval: 'month' })).body.priceId, 'crash@example.com')
  forward(32)
  const charged = () => [...provider.payments.values()].filter((p) => p.metadata.invoice_id && p.amountCents === 2200).length
  const real = provider.chargeSaved.bind(provider)
  // The charge goes through at the provider, then we lose the answer and the provider forgets the key.
  provider.chargeSaved = async (input) => { await real({ ...input, idempotencyKey: `${input.idempotencyKey}_forgotten` }); throw new Error('crash') }
  await renewDue(ctx)
  provider.chargeSaved = real
  assert.equal(charged(), 1)
  forward(1)
  await renewDue(ctx)
  assert.equal(charged(), 1)
  assert.equal((await rows(db, 'select 1 from orders where subscription_id = $1', [order.subscription_id])).length, 2)
})

test('a buyer changes the card and the failed renewal runs again', async () => {
  const order = await buy((await call('/v1/products', { name: '카드', amount: 2500, interval: 'month' })).body.priceId, 'card@example.com')
  forward(32)
  provider.decline = true
  await renewDue(ctx)
  provider.decline = false
  const go = browser()
  const link = (await go('/portal', { email: 'card@example.com' })).text.match(/\/portal\/portal_[\w-]+/)![0]
  const setup = (await go(`${link}/subscriptions/${order.subscription_id}/card`)).text.match(/name="setup" value="([^"]+)"/)![1]
  assert.equal((await go(`${link}/subscriptions/${order.subscription_id}/card`, { setup: 'fake_seti_999' })).status, 400)
  assert.equal((await go(`${link}/subscriptions/${order.subscription_id}/card`, { setup })).status, 303)
  await renewDue(ctx)
  assert.equal((await one(db, 'select status from subscriptions where id = $1', [order.subscription_id]))!.status, 'active')
})

test('mail is queued for receipts, links and notices, and sent once', async () => {
  const sent: { to: string; subject: string }[] = []
  forward(27)
  await noticeRenewals(ctx)
  const again = await noticeRenewals(ctx)
  assert.equal(again, 0)
  const mailer = { async send(to: string, subject: string) { sent.push({ to, subject }) } }
  while (await sendMail(db, mailer, new Date(Date.now() + 1000))) { /* drain */ }
  for (const word of ['영수증', '내 주문 링크', '결제가 실패', '정산 계좌', '곧 결제']) assert.ok(sent.some((m) => m.subject.includes(word)), word)
  assert.equal((await one(db, `select count(*) as n from emails where sent_at is null or body <> ''`))!.n, 0)
})

test('reconciliation reports an order the provider does not agree with', async () => {
  const ours = await reconcile(ctx, 3650)
  assert.deepEqual(ours, [])
  const payment = [...provider.payments.values()].at(-1)!
  const amount = payment.amountCents
  payment.amountCents = amount + 1
  assert.equal((await reconcile(ctx, 3650)).length, 1)
  payment.amountCents = amount
})

test('only a trusted proxy may name the client address', () => {
  assert.equal(clientIp('10.0.0.1', '1.1.1.1', 0), '10.0.0.1')
  assert.equal(clientIp('10.0.0.1', '9.9.9.9, 1.1.1.1', 1), '1.1.1.1')
})

test('TOTP matches the RFC 6238 test value', () => {
  assert.equal(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082')
})

test('a public address passes the webhook check, our own network does not', async () => {
  for (const url of ['https://8.8.8.8/', 'https://93.184.216.34/']) await assertPublicUrl(url)
  for (const url of ['https://[::ffff:127.0.0.1]/', 'https://[64:ff9b::a9fe:a9fe]/']) await assert.rejects(assertPublicUrl(url), url)
})

test('a broken request line does not take the server down', async () => {
  const { port } = app.address() as AddressInfo
  const reply = await new Promise<string>((done) => {
    const socket = tcp(port, '127.0.0.1', () => socket.end('GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'))
    let text = ''
    socket.on('data', (d) => { text += d }).on('close', () => done(text))
  })
  assert.match(reply, /^HTTP\/1.1 400/)
  assert.equal((await fetch(`${base}/terms`)).status, 200)
})

const product = async (name: string, amount: number, interval?: string) => (await call('/v1/products', { name, amount, interval })).body.priceId as string

test('reloading the amount page reuses the payment; new details replace it', async () => {
  const made = await call('/v1/checkouts', { price_id: await product('다시', 1200) })
  const buyer = { email: 'again@example.com', country: 'KR' }
  const first = await startPayment(ctx, made.body.id, buyer)
  assert.equal((await startPayment(ctx, made.body.id, buyer)).payment.paymentId, first.payment.paymentId)
  const changed = await startPayment(ctx, made.body.id, { ...buyer, country: 'DE' })
  assert.notEqual(changed.payment.paymentId, first.payment.paymentId)
  assert.equal(provider.payments.get(first.payment.paymentId)!.status, 'failed')
  await assert.rejects(startPayment(ctx, made.body.id, { email: 'a@example.com', country: 'US' }))
})

test('a one-time purchase leaves the subscription card alone', async () => {
  const subscribed = await buy(await product('월', 1000, 'month'), 'both@example.com')
  const card = () => one(db, 'select provider_customer_id, provider_method_id from subscriptions where id = $1', [subscribed.subscription_id])
  const before_ = await card()
  const once = await buy(await product('한번', 900), 'both@example.com')
  const payment = provider.payments.get(once.provider_payment_id)!
  payment.customerId = 'other'
  payment.methodId = 'loose'
  assert.deepEqual(await card(), before_)
})

test('a renewal charged just before cancelling is still booked', async () => {
  const order = await buy(await product('해지', 1000, 'month'), 'late@example.com')
  forward(32)
  const real = provider.chargeSaved.bind(provider)
  provider.chargeSaved = async (input) => { await real(input); throw new Error('crash') }
  await renewDue(ctx)
  provider.chargeSaved = real
  await db.query(`update subscriptions set status = 'cancelled' where id = $1`, [order.subscription_id])
  forward(1)
  await renewDue(ctx)
  await renewDue(ctx)
  assert.equal((await rows(db, 'select 1 from orders where subscription_id = $1', [order.subscription_id])).length, 2)
})

test('a long stop bills once, not once per missed period', async () => {
  const order = await buy(await product('정지', 1000, 'month'), 'gap@example.com')
  forward(125)
  for (let i = 0; i < 4; i++) await renewDue(ctx)
  assert.equal((await rows(db, 'select 1 from orders where subscription_id = $1', [order.subscription_id])).length, 2)
})

test('a disputed subscription cannot be resumed, and closed before opened is retried', async () => {
  const order = await buy(await product('분쟁', 1000, 'month'), 'disp@example.com')
  const closed = { id: 'evt_c', type: 'dispute.closed' as const, disputeId: 'dp_9', won: true }
  await assert.rejects(handleProviderEvent(ctx, closed))
  await handleProviderEvent(ctx, { id: 'evt_o', type: 'dispute.opened', disputeId: 'dp_9', paymentId: order.provider_payment_id, amountCents: order.total_cents })
  await handleProviderEvent(ctx, closed)
  assert.equal((await call(`/v1/subscriptions/${order.subscription_id}/resume`, {})).status, 404)
  assert.equal(await ledgerSum(), 0)
})

test('tax is not returned twice when a dispute follows a partial refund', async () => {
  const order = await buy(await product('세금', 2000), 'taxed@example.com')
  await call(`/v1/orders/${order.id}/refund`, { amount: 1100 }, apiKey, { 'idempotency-key': 't' })
  await handleProviderEvent(ctx, { id: 'evt_t', type: 'dispute.opened', disputeId: 'dp_t', paymentId: order.provider_payment_id, amountCents: 2200 })
  const tax = await one(db, `select sum(amount_cents) as s from ledger_entries where order_id = $1 and account = 'tax_payable'`, [order.id])
  assert.equal(tax!.s, 0)
})

test('a refund whose answer is lost is finished later, once; a failed one is undone', async () => {
  const order = await buy(await product('유실', 3000), 'lost@example.com')
  const real = provider.refund.bind(provider)
  provider.refund = async (...args) => { await real(...args); throw new Error('timeout') }
  assert.equal((await call(`/v1/orders/${order.id}/refund`, {}, apiKey, { 'idempotency-key': 'l' })).status, 500)
  provider.refund = real
  const made = provider.refunds.size
  assert.equal((await call(`/v1/orders/${order.id}/refund`, {}, apiKey, { 'idempotency-key': 'other' })).status, 400)
  forward(1)
  await settlePendingRefunds(ctx)
  await settlePendingRefunds(ctx)
  const state = () => one(db, 'select status, refunded_cents from orders where id = $1', [order.id])
  assert.deepEqual(await state(), { status: 'refunded', refunded_cents: 3300 })
  assert.equal(provider.refunds.size, made)
  const row = (await one(db, 'select * from refunds where order_id = $1', [order.id]))!
  const failed = { type: 'refund.failed' as const, refundId: row.provider_refund_id }
  await handleProviderEvent(ctx, { id: 'evt_f1', ...failed })
  await handleProviderEvent(ctx, { id: 'evt_f2', ...failed })
  assert.deepEqual(await state(), { status: 'paid', refunded_cents: 0 })
  assert.equal(await ledgerSum(), 0)
})

test('a second payment for one checkout is returned and its events are accepted', async () => {
  const made = await call('/v1/checkouts', { price_id: await product('두번', 800) })
  const started = await startPayment(ctx, made.body.id, { email: 'dup@example.com', country: 'KR' })
  const first = started.payment
  const second = { ...first, paymentId: 'fake_pay_second', metadata: { ...first.metadata } }
  provider.payments.set(second.paymentId, second)
  provider.succeed(first.paymentId)
  provider.succeed(second.paymentId)
  await completePayment(ctx, first.paymentId)
  await completePayment(ctx, second.paymentId)
  await completePayment(ctx, second.paymentId)
  assert.equal([...provider.refunds.values()].filter((r) => r.paymentId === second.paymentId).length, 1)
  await handleProviderEvent(ctx, { id: 'evt_dup', type: 'refund.created', refundId: 're_dup', paymentId: second.paymentId, amountCents: 880 })
  assert.equal((await rows(db, 'select 1 from orders where checkout_id = $1', [made.body.id])).length, 1)
})

test('Stripe inquiries are ignored; only withdrawn funds open a dispute', () => {
  const stripe = new StripeProvider('sk_test_x', 'whsec_x')
  const at = 1_800_000_000
  const parse = (type: string, status: string) => {
    const body = JSON.stringify({ id: 'e', type, data: { object: { id: 'dp', status, amount: 1, payment_intent: 'pi' } } })
    return stripe.parseWebhook(body, `t=${at},v1=${createHmac('sha256', 'whsec_x').update(`${at}.${body}`).digest('hex')}`, at * 1000).type
  }
  assert.equal(parse('charge.dispute.created', 'warning_needs_response'), 'ignored')
  assert.equal(parse('charge.dispute.closed', 'warning_closed'), 'ignored')
  assert.equal(parse('charge.dispute.funds_withdrawn', 'needs_response'), 'dispute.opened')
})

test('a changed bank account marks a waiting payout instead of returning its money', async () => {
  forward(200)
  await db.query(`update payouts set status = 'failed' where status = 'pending'`)
  await db.query('update sellers set payout_account_changed_at = $2 where id = $1', [sellerId, new Date(clock.getTime() - 10 * DAY)])
  await buy(await product('정산', 90000), 'payout@example.com')
  forward(40)
  const [payout] = await buildPayouts(ctx)
  assert.ok(payout)
  await db.query('update users set totp_last_step = 0')
  const { totp_secret: key } = (await one(db, `select totp_secret from users where email = 'seller@example.com'`))!
  const code = () => totpCode(key, Math.floor(Date.now() / 30_000))
  const seller = browser()
  await seller('/login', { email: 'seller@example.com', password: 'a long password', code: await previousCode(key) })
  await seller('/dashboard/payouts')
  assert.equal((await seller('/dashboard/payouts/account', { holder: 'Lee', bank: 'B', number: '999', code: code() })).status, 303)
  assert.deepEqual(await one(db, 'select status, account_changed from payouts where id = $1', [payout.id]), { status: 'pending', account_changed: true })
})

test('changing one card leaves the other subscriptions of that address alone', async () => {
  const mine = await buy(await product('내 것', 1000, 'month'), 'victim@example.com')
  const theirs = await buy(await product('남의 것', 1100, 'month'), 'victim@example.com')
  const method = async (id: string) => (await one(db, 'select provider_method_id as m from subscriptions where id = $1', [id]))!.m
  const before_ = await method(theirs.subscription_id)
  const go = browser()
  const link = (await go('/portal', { email: 'victim@example.com' })).text.match(/\/portal\/portal_[\w-]+/)![0]
  const path = `${link}/subscriptions/${mine.subscription_id}/card`
  const setup = (await go(path)).text.match(/name="setup" value="([^"]+)"/)![1]
  assert.equal((await go(path, { setup })).status, 303)
  assert.equal(await method(mine.subscription_id), 'fake_card_new')
  assert.equal(await method(theirs.subscription_id), before_)
})

test('cancelling while a renewal is processing keeps what was paid for', async () => {
  const order = await buy(await product('처리중', 1000, 'month'), 'slow@example.com')
  forward(32)
  const real = provider.chargeSaved.bind(provider)
  let pending = ''
  provider.chargeSaved = async (input) => {
    const made = await real(input)
    if (input.metadata.subtotal === '1000' && !pending) { pending = made.paymentId; made.status = 'processing' }
    return made
  }
  await renewDue(ctx)
  provider.chargeSaved = real
  const mine = () => one(db, 'select status, current_period_end from subscriptions where id = $1', [order.subscription_id])
  await db.query(`update subscriptions set status = 'cancelled' where id = $1`, [order.subscription_id])
  forward(1)
  await renewDue(ctx)
  assert.equal((await mine())!.status, 'cancelled')
  provider.succeed(pending)
  await renewDue(ctx)
  const after_ = (await mine())!
  assert.equal(after_.status, 'cancelled')
  assert.ok(after_.current_period_end > clock)
})

test('a payment that no longer matches the page is replaced', async () => {
  const made = await call('/v1/checkouts', { price_id: await product('대조', 1000) })
  const buyer = { email: 'match@example.com', country: 'KR' }
  const first = await startPayment(ctx, made.body.id, buyer)
  provider.payments.get(first.payment.paymentId)!.amountCents = 1
  const second = await startPayment(ctx, made.body.id, buyer)
  assert.equal(second.payment.amountCents, second.total)
})

test('a refund that failed before it was reported is never booked', async () => {
  const order = await buy(await product('선실패', 1000), 'early@example.com')
  await handleProviderEvent(ctx, { id: 'evt_e1', type: 'refund.failed', refundId: 're_early' })
  await handleProviderEvent(ctx, { id: 'evt_e2', type: 'refund.created', refundId: 're_early', paymentId: order.provider_payment_id, amountCents: 1100 })
  assert.equal((await one(db, 'select refunded_cents from orders where id = $1', [order.id]))!.refunded_cents, 0)
})

test('a past due subscription is billed once after a long stop', async () => {
  const order = await buy(await product('연체', 1000, 'month'), 'overdue@example.com')
  forward(32)
  provider.decline = true
  await renewDue(ctx)
  provider.decline = false
  forward(90)
  for (let i = 0; i < 4; i++) await renewDue(ctx)
  assert.equal((await rows(db, 'select 1 from orders where subscription_id = $1', [order.subscription_id])).length, 2)
})

async function adminBrowser() {
  await db.query('update users set totp_last_step = 0')
  const { totp_secret: key } = (await one(db, `select totp_secret from users where email = 'boss@example.com'`))!
  const go = browser()
  await go('/login', { email: 'boss@example.com', password: 'a long password', code: totpCode(key, Math.floor(Date.now() / 30_000)) })
  await go('/admin')
  return go
}

const mailedLink = async (email: string, kind: string) =>
  (await one(db, `select body from emails where recipient = $1 and body like $2 order by created_at desc limit 1`, [email, `%/${kind}/%`]))!
    .body.match(new RegExp(`/${kind}/${kind}_[\\w-]+`))![0] as string

test('tax is reported by country, exported and settled once', async () => {
  clock = new Date('2029-03-10T00:00:00Z')
  await buy(await product('한국', 1000), 'kr@example.com', 'KR')
  await buy(await product('독일', 1000), 'de@example.com', 'DE')
  const de = async () => (await taxReport(db, '2029-03')).find((r) => r.country === 'DE')!
  assert.deepEqual([(await de()).gross, (await de()).tax], [1190, 190])
  const go = await adminBrowser()
  assert.match((await go('/admin/accounting?month=2029-03')).text, /DE/)
  const file = await go('/admin/accounting/tax.csv?month=2029-03')
  assert.match(file.text, /2029-03,DE,,11\.90,10\.00,1\.90,0\.00/)
  assert.match((await go('/admin/accounting/journal.csv?month=2029-03')).text, /tax_payable/)
  await go('/admin/accounting?month=2029-03')
  const owedBefore = (await taxOwed(db)).find((r) => r.country === 'DE')!.owed
  const payment = { country: 'DE', period: '2029-03', amount: '1.90', reference: 'ref-1' }
  assert.equal((await go('/admin/accounting/payments', payment)).status, 303)
  assert.equal((await go('/admin/accounting/payments', payment)).status, 409)
  assert.equal((await taxOwed(db)).find((r) => r.country === 'DE')?.owed ?? 0, owedBefore - 190)
  assert.equal((await de()).paid, 190)
  assert.equal(await ledgerSum(), 0)
  assert.equal((await go('/admin/accounting?month=nonsense')).status, 400)
})

test('a spreadsheet cannot be handed a formula', () => {
  assert.equal(csv(['a'], [['=1+1'], [-5]]), "\uFEFFa\r\n'=1+1\r\n-5\r\n")
})

test('a forgotten password is reset by mail and old sessions end', async () => {
  const old = browser()
  await old('/signup', { email: 'forgot@example.com', password: 'a long password' })
  const go = browser()
  await go('/forgot', { email: 'forgot@example.com' })
  const link = await mailedLink('forgot@example.com', 'reset')
  await go(link, { password: 'another long password' })
  assert.equal((await go(link, { password: 'third long password' })).status, 410)
  assert.equal((await old('/dashboard')).location, '/login')
  assert.equal((await browser()('/login', { email: 'forgot@example.com', password: 'another long password' })).status, 303)
})

test('a recovery code works once, and an admin can clear a lost second factor', async () => {
  const user = browser()
  await user('/signup', { email: 'lostphone@example.com', password: 'a long password' })
  await db.query(`update users set email_verified = true where email = 'lostphone@example.com'`)
  const key = (await user('/dashboard/security')).text.match(/<code>([A-Z2-7]{32})<\/code>/)![1]
  const shown = await user('/dashboard/security', { password: 'a long password', code: totpCode(key, Math.floor(Date.now() / 30_000)) })
  const { id } = (await one(db, `select id from users where email = 'lostphone@example.com'`))!
  const [first, second] = [...shown.text.matchAll(/<code>([0-9a-f]{16})<\/code>/g)].map((m) => m[1])
  const login = (code: string) => browser()('/login', { email: 'lostphone@example.com', password: 'a long password', code })
  assert.equal((await login(first)).status, 303)
  assert.equal((await login(first)).status, 401)
  const go = await adminBrowser()
  await go('/admin/users?q=lostphone@example.com')
  assert.equal((await go(`/admin/users/${id}/clear-2fa`, { reason: 'video call' })).status, 303)
  assert.equal((await user('/dashboard')).location, '/login')
  assert.equal((await login(second)).status, 303)
})

test('admin finds an order, sees its ledger and refunds it', async () => {
  const order = await buy(await product('운영', 1500), 'findme@example.com')
  const go = await adminBrowser()
  assert.match((await go('/admin/orders?q=findme@example.com')).text, new RegExp(order.id))
  const detail = await go(`/admin/orders/${order.id}`)
  assert.match(detail.text, /fee_revenue/)
  const key = detail.text.match(/name="key" value="([^"]+)"/)![1]
  await go(`/admin/orders/${order.id}/refund`, { key })
  assert.equal((await one(db, 'select status from orders where id = $1', [order.id]))!.status, 'refunded')
  for (const path of ['/admin/audit', '/admin/failures', `/admin/sellers/${sellerId}`]) assert.equal((await go(path)).status, 200, path)
  assert.equal((await browser()('/admin/orders')).location, '/login')
})

test('turning 2FA on ends other sessions, and their secret is not the one enabled', async () => {
  const owner = browser()
  await owner('/signup', { email: 'two@sessions.com', password: 'a long password' })
  await db.query(`update users set email_verified = true where email = 'two@sessions.com'`)
  const intruder = browser()
  await intruder('/login', { email: 'two@sessions.com', password: 'a long password' })
  const secretOf = async (go: ReturnType<typeof browser>) => (await go('/dashboard/security')).text.match(/<code>([A-Z2-7]{32})<\/code>/)![1]
  const seen = await secretOf(intruder)
  const mine = await secretOf(owner)
  assert.notEqual(seen, mine)
  await owner('/dashboard/security', { password: 'a long password', code: totpCode(mine, Math.floor(Date.now() / 30_000)) })
  assert.equal((await intruder('/dashboard')).location, '/login')
})

test('an address someone else signed up with can be taken back by its owner', async () => {
  const squatter = browser()
  await squatter('/signup', { email: 'taken@example.com', password: 'squatter password' })
  assert.equal((await squatter('/dashboard/security', { password: 'squatter password', code: '000000' })).status, 403)
  await db.query(`update users set totp_enabled = true, totp_secret = 'AAAA' where email = 'taken@example.com'`)
  const owner = browser()
  await owner('/forgot', { email: 'taken@example.com' })
  await owner(await mailedLink('taken@example.com', 'reset'), { password: 'the owner password', cut: 'yes' })
  assert.equal((await browser()('/login', { email: 'taken@example.com', password: 'the owner password' })).status, 303)
})

test('tax paid counts for the month it was for, and a wrong entry is undone', async () => {
  clock = new Date('2030-01-10T00:00:00Z')
  await buy(await product('신고', 1000), 'filing@example.com', 'JP')
  const jp = async (at: string) => (await taxReport(db, at)).find((r) => r.country === 'JP')
  const owed = async () => (await taxOwed(db)).find((r) => r.country === 'JP')!.owed
  const before_ = await owed()
  clock = new Date('2030-02-05T00:00:00Z')
  const go = await adminBrowser()
  await go('/admin/accounting')
  const entry = { country: 'JP', period: '2030-01', amount: '1.00', reference: 'jp-1' }
  assert.equal((await go('/admin/accounting/payments', { ...entry, amount: '1000.00' })).status, 409)
  await go('/admin/accounting/payments', entry)
  assert.equal((await jp('2030-01'))!.paid, 100)
  assert.equal(await jp('2030-02'), undefined)
  const { id } = (await one(db, `select id from tax_payments where reference = 'jp-1'`))!
  await go(`/admin/accounting/payments/${id}/cancel`, {})
  assert.equal(await owed(), before_)
  assert.equal((await jp('2030-01'))!.paid, 0)
  assert.equal((await go('/admin/accounting/payments', entry)).status, 303)
  assert.equal(await ledgerSum(), 0)
})

test('only real US states and Canadian provinces are accepted', async () => {
  const made = await call('/v1/checkouts', { price_id: await product('주', 1000) })
  await assert.rejects(startPayment(ctx, made.body.id, { email: 'r@example.com', country: 'US', postal: '10001', region: 'ZZ9' }))
  await assert.rejects(startPayment(ctx, made.body.id, { email: 'r@example.com', country: 'CA', postal: 'M5V' }))
})

// Offers: discounts, free trials, plan changes, pause, files, store, affiliates and news mail.
const apply = (path: string, fields: Record<string, string>) => browser()(path, fields)

test('a discount lowers the charge and tax, counts its uses and repeats only when asked', async () => {
  clock = new Date('2028-01-10T00:00:00Z')
  const { priceId } = await createProduct(db, sellerId, { name: '할인 구독', amountCents: 2000, interval: 'month' })
  await createDiscount(db, sellerId, { code: 'once50', percent: 50, maxUses: 1 })
  const made = await createCheckout(ctx, sellerId, { priceId })
  const started = await startPayment(ctx, made.id, { email: 'deal@example.com', country: 'KR', code: 'ONCE50' })
  assert.deepEqual([started.subtotal, started.discount, started.tax, started.total], [1000, 1000, 100, 1100])
  provider.succeed(started.payment.paymentId)
  const order = (await completePayment(ctx, started.payment.paymentId))!
  assert.equal(order.discount_cents, 1000)
  const other = await createCheckout(ctx, sellerId, { priceId })
  await assert.rejects(() => startPayment(ctx, other.id, { email: 'late@example.com', country: 'KR', code: 'ONCE50' }), /다 썼어요/)
  forward(32)
  await renewDue(ctx)
  const renewal = (await one(db, 'select * from orders where subscription_id = $1 and id <> $2', [order.subscription_id, order.id]))!
  assert.equal(renewal.subtotal_cents, 2000, 'a one-time discount does not repeat')
  assert.equal(renewal.license_key, order.license_key, 'a subscription keeps its key')
  assert.equal(await ledgerSum(), 0)
})

test('a free trial takes no money, then charges when it ends; cancelling in time costs nothing', async () => {
  clock = new Date('2028-03-01T00:00:00Z')
  const { priceId } = await createProduct(db, sellerId, { name: '체험 구독', amountCents: 3000, interval: 'month', trialDays: 7 })
  const start = async (email: string) => {
    const made = await createCheckout(ctx, sellerId, { priceId })
    const path = `/checkout/${made.id}`
    const go = browser()
    await go(path)
    assert.match((await go(path, { email, country: 'KR' })).text, /시험 카드 등록하고 시작하기/)
    assert.equal((await go(`${path}/test-trial`, {})).location, `${path}/done`)
    assert.match((await go(`${path}/done`)).text, /무료 체험이 시작됐어요/)
    return (await one(db, 'select * from subscriptions where checkout_id = $1', [made.id]))!
  }
  const stays = await start('stays@example.com')
  const leaves = await start('leaves@example.com')
  assert.equal(stays.status, 'trialing')
  assert.equal((await rows(db, 'select 1 from orders where subscription_id = $1', [stays.id])).length, 0)
  assert.equal((await call('/v1/licenses/validate', { key: stays.license_key })).body.valid, true)
  await setCancelled(ctx, leaves.id, { sellerId }, true)
  const again = await createCheckout(ctx, sellerId, { priceId })
  await assert.rejects(() => startTrial(ctx, again.id, { email: 'leaves@example.com', country: 'KR' }), /이미 이용한/)
  forward(8)
  await renewDue(ctx)
  const after = await rows(db, 'select s.status, o.total_cents, o.license_key from subscriptions s left join orders o on o.subscription_id = s.id where s.id = any($1::uuid[]) order by s.status', [[stays.id, leaves.id]])
  assert.deepEqual(after.map((r) => [r.status, r.total_cents]), [['active', 3300], ['expired', null]])
  assert.equal((await call('/v1/licenses/validate', { key: leaves.license_key })).body.valid, false)
})

test('a plan change waits for the next charge, and a pause stops charges until resumed', async () => {
  clock = new Date('2028-05-01T00:00:00Z')
  const { productId, priceId } = await createProduct(db, sellerId, { name: '요금제', amountCents: 1000, interval: 'month' })
  const bigger = await addPrice(db, sellerId, productId, { amountCents: 2500, interval: 'month' })
  const first = await buy(priceId, 'plan@example.com')
  const id = first.subscription_id
  await changePlan(ctx, id, { sellerId }, bigger)
  forward(32)
  await renewDue(ctx)
  const charged = () => rows(db, 'select subtotal_cents from orders where subscription_id = $1 order by created_at', [id])
  assert.deepEqual((await charged()).map((o) => o.subtotal_cents), [1000, 2500])
  await setPaused(ctx, id, { sellerId }, true)
  forward(90)
  await renewDue(ctx)
  assert.equal((await charged()).length, 2)
  assert.equal((await call('/v1/licenses/validate', { key: first.license_key })).body.valid, false)
  await setPaused(ctx, id, { sellerId }, false)
  await renewDue(ctx)
  assert.equal((await charged()).length, 3, 'one charge on coming back, not one per missed month')
  const elsewhere = await createProduct(db, sellerId, { name: '다른 상품', amountCents: 500, interval: 'month' })
  await assert.rejects(() => changePlan(ctx, id, { sellerId }, elsewhere.priceId), /요금제를 찾지/)
})

test('a file is downloaded only by someone who paid for its product', async () => {
  const { productId, priceId } = await createProduct(db, sellerId, { name: '전자책', amountCents: 900 })
  await addFile(db, sellerId, productId, { name: '../책.pdf', bytes: Buffer.from('%PDF the book') })
  await assert.rejects(() => addFile(db, sellerId, productId, { name: 'big', bytes: Buffer.alloc(11 * 1024 * 1024) }), /10MB/)
  const file = (await one(db, 'select id, name from product_files where product_id = $1', [productId]))!
  assert.equal(file.name, '.._책.pdf')
  const order = await buy(priceId, 'reader@example.com')
  const got = await fetch(`${base}/checkout/${order.checkout_id}/files/${file.id}`)
  assert.equal(await got.text(), '%PDF the book')
  assert.match(got.headers.get('content-disposition')!, /^attachment/)
  const unpaid = await createCheckout(ctx, sellerId, { priceId })
  assert.equal((await fetch(`${base}/checkout/${unpaid.id}/files/${file.id}`)).status, 404)
})

test('the store sells, an affiliate link is credited, and refunds take back their share', async () => {
  const { priceId } = await createProduct(db, sellerId, { name: '스토어 상품', amountCents: 5000 })
  await saveStore(db, sellerId, { slug: 'test-shop', intro: '<b>hi</b>', on: true })
  const code = await createAffiliate(db, sellerId, { name: '파트너', email: 'p@example.com', percent: 20 })
  const front = await (await fetch(`${base}/s/test-shop?ref=${code}`)).text()
  assert.match(front, /스토어 상품/)
  assert.doesNotMatch(front, /<b>hi<\/b>/)
  const go = await apply(`/s/test-shop/buy/${priceId}`, { ref: code })
  const id = go.location!.split('/').pop()!
  const started = await startPayment(ctx, id, { email: 'via@example.com', country: 'US', postal: '10001', region: 'NY' })
  provider.succeed(started.payment.paymentId)
  const order = (await completePayment(ctx, started.payment.paymentId))!
  assert.equal(order.affiliate_cents, 1000)
  await refund(ctx, order.id, { amount: 2500, key: 'half', sellerId })
  assert.equal(Number((await affiliateReport(db, sellerId))[0].earned_cents), 500)
})

test('news goes only to buyers who asked, is marked as an ad, and can be stopped', async () => {
  const { priceId } = await createProduct(db, sellerId, { name: '소식 상품', amountCents: 700 })
  const made = await createCheckout(ctx, sellerId, { priceId })
  const started = await startPayment(ctx, made.id, { email: 'yes@example.com', country: 'KR', marketing: true })
  provider.succeed(started.payment.paymentId)
  await completePayment(ctx, started.payment.paymentId)
  await assert.rejects(() => broadcast(db, sellerId, { subject: '새 소식', body: '안녕하세요' }, 'http://local.test', clock), /아직 없어요/)
  const ask = (await one(db, `select body from emails where recipient = 'yes@example.com' and subject like '%받기 확인%'`))!
  await apply(ask.body.match(/\/subscribe\/[\w-]+/)![0], {})
  assert.equal(await broadcast(db, sellerId, { subject: '새 소식', body: '안녕하세요' }, 'http://local.test', clock), 1)
  const mail = (await one(db, `select * from emails where subject like '(광고)%' order by created_at desc`))!
  assert.equal(mail.recipient, 'yes@example.com')
  await assert.rejects(() => broadcast(db, sellerId, { subject: '또', body: 'x' }, 'http://local.test', clock), /하루에 한 번/)
  const link = mail.body.match(/\/unsubscribe\/[\w-]+/)![0]
  await apply(link, {})
  forward(2)
  await assert.rejects(() => broadcast(db, sellerId, { subject: '또', body: 'x' }, 'http://local.test', clock), /아직 없어요/)
})

test('the new seller pages open, and a file upload needs the session token', async () => {
  const owner = (await one(db, 'select owner_id from sellers where id = $1', [sellerId]))!.owner_id
  const cookie = `session=${await accounts.openSession(db, owner)}`
  const get = (path: string) => fetch(base + path, { redirect: 'manual', headers: { cookie } })
  for (const path of ['/dashboard', '/dashboard/products', '/dashboard/discounts', '/dashboard/affiliates', '/dashboard/emails', '/dashboard/store'])
    assert.equal((await get(path)).status, 200, path)
  const product = (await one(db, 'select id from products where seller_id = $1 limit 1', [sellerId]))!.id
  const csrf = (await (await get(`/dashboard/products/${product}`)).text()).match(/name="csrf" value="([^"]+)"/)![1]
  const upload = (token: string) => {
    const body = new FormData()
    body.set('csrf', token)
    body.set('file', new Blob(['hello']), 'hello.txt')
    return fetch(`${base}/dashboard/products/${product}/files`, { method: 'POST', redirect: 'manual', headers: { cookie }, body })
  }
  assert.equal((await upload('wrong')).status, 403)
  assert.equal((await upload(csrf)).status, 303)
  assert.equal((await rows(db, `select 1 from product_files where product_id = $1 and name = 'hello.txt'`, [product])).length, 1)
  assert.match(await (await fetch(`${base}/`)).text(), /판매 시작하기/)
})

test('pause waits for a charge under way, a limited code counts trials, and a re-sent form cannot strip a paid discount', async () => {
  clock = new Date('2029-01-01T00:00:00Z')
  const { productId, priceId } = await createProduct(db, sellerId, { name: '고침', amountCents: 2000, interval: 'month' })
  const first = await buy(priceId, 'race@example.com')
  await db.query(`insert into invoices (subscription_id, period_start, attempted_at)
    select id, current_period_end, $2 from subscriptions where id = $1`, [first.subscription_id, clock])
  await assert.rejects(() => setPaused(ctx, first.subscription_id, { sellerId }, true), /찾지 못했/)

  await createDiscount(db, sellerId, { code: 'ONE', percent: 50, maxUses: 1 })
  const trial = await createProduct(db, sellerId, { name: '체험2', amountCents: 2000, interval: 'month', trialDays: 7 })
  const a = await createCheckout(ctx, sellerId, { priceId: trial.priceId })
  const b = await createCheckout(ctx, sellerId, { priceId: trial.priceId })
  await startTrial(ctx, a.id, { email: 'a@example.com', country: 'KR', code: 'ONE' })
  await assert.rejects(() => startTrial(ctx, b.id, { email: 'b@example.com', country: 'KR', code: 'ONE' }), /다 썼어요/)

  await createDiscount(db, sellerId, { code: 'KEEP', percent: 50 })
  const made = await createCheckout(ctx, sellerId, { priceId })
  const started = await startPayment(ctx, made.id, { email: 'twice@example.com', country: 'KR', code: 'KEEP' })
  provider.succeed(started.payment.paymentId)
  await assert.rejects(() => startPayment(ctx, made.id, { email: 'twice@example.com', country: 'KR' }), /처리되고/)
  assert.equal((await completePayment(ctx, started.payment.paymentId))!.discount_cents, 1000)

  // Someone who already had a trial buys the same price outright.
  const id = (await one(db, 'select setup_id from checkouts where id = $1', [a.id]))!.setup_id
  await completeTrial(ctx, a.id, id)
  const again = await createCheckout(ctx, sellerId, { priceId: trial.priceId })
  assert.equal((await startPayment(ctx, again.id, { email: 'a@example.com', country: 'KR' })).total, 2200)
  assert.ok(productId)
})

test('a shared database keeps us in our schema even when the address says otherwise', async () => {
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('options', '-c search_path=public')
  const database = (await one(db, 'select current_database() as name'))!.name
  const own = connect(url.toString(), { schema: 'shared_check', database })
  try {
    await claimSchema(own, { schema: 'shared_check', database })
    // Several connections at once: every one of them has to be in our schema.
    const seen = await Promise.all([1, 2, 3, 4].map(() => one(own, 'select current_schema() as name, pg_sleep(0.05)')))
    assert.deepEqual(seen.map((r) => r!.name), Array(4).fill('shared_check'))
  } finally {
    await own.end()
    await db.query('drop schema if exists shared_check')
  }
})
