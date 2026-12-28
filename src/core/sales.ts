import { randomUUID } from 'node:crypto'
import { one, transaction, type Db, type Tx } from '../db.ts'
import { overNewSellerCap, platformFee, splitSale } from '../policy.ts'
import type { PaymentProvider, PaymentResult } from '../providers/types.ts'
import { AppError, dollars } from '../util.ts'
import { queueMail } from './mail.ts'
import { post } from './ledger.ts'
import { addPeriod } from './period.ts'
import { settleInvoice } from './subscriptions.ts'
import { enqueue } from './webhooks.ts'

export interface Context { db: Db; provider: PaymentProvider; now: () => Date }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function createCheckout(ctx: Context, sellerId: string, input: { priceId: string; email?: string; custom?: object; successUrl?: string }) {
  const price = await one(ctx.db, `select p.id from prices p join products pr on pr.id = p.product_id
    where p.id::text = $1 and pr.seller_id = $2 and p.active and pr.active`, [input.priceId, sellerId])
  if (!price) throw new AppError('not_found', '판매 중인 가격을 찾지 못했어요', 404)
  if (input.successUrl && !/^https?:\/\//.test(input.successUrl)) throw new AppError('bad_url', 'success_url 은 http(s) 주소여야 해요')
  return (await one(ctx.db, `insert into checkouts (seller_id, price_id, email, custom, success_url, expires_at)
    values ($1,$2,$3,$4,$5,$6) returning *`,
    [sellerId, price.id, input.email ?? null, JSON.stringify(input.custom ?? {}), input.successUrl ?? null,
      new Date(ctx.now().getTime() + 86_400_000)]))!
}

export async function getCheckout(db: Tx, id: string) {
  return one(db, `select c.*, p.amount_cents, p.interval, pr.name as product_name, pr.description,
      s.name as seller_name, s.status as seller_status, s.approved_at, s.created_at as seller_created
    from checkouts c join prices p on p.id = c.price_id join products pr on pr.id = p.product_id
    join sellers s on s.id = c.seller_id where c.id::text = $1`, [id])
}

const REGIONS: Record<string, string[]> = {
  US: 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '),
  CA: 'AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '),
}

export interface Buyer { email: string; country: string; postal?: string; region?: string }

/**
 * Works out tax and total for this buyer and opens a payment for that amount. The
 * same details give the same payment again, so reload and retry are safe.
 */
export async function startPayment(ctx: Context, checkoutId: string, input: Buyer) {
  const email = input.email.trim().toLowerCase()
  const country = input.country.trim().toUpperCase()
  const postal = input.postal?.trim().toUpperCase() || undefined
  // A state only means something in these two; elsewhere it would split the tax report.
  const region = (['US', 'CA'].includes(country) && input.region?.trim().toUpperCase()) || undefined
  if (!EMAIL.test(email) || email.length > 254) throw new AppError('bad_email', '메일 주소를 확인해 주세요')
  if (!/^[A-Z]{2}$/.test(country)) throw new AppError('bad_country', '나라를 골라 주세요')
  if (country === 'US' && !postal) throw new AppError('postal_required', '미국은 우편번호가 필요해요')
  if (region && !REGIONS[country]?.includes(region)) throw new AppError('bad_region', '주 코드를 확인해 주세요')
  if (country === 'US' && !region) throw new AppError('region_required', '미국은 주 코드가 필요해요')
  if (country === 'CA' && !region) throw new AppError('region_required', '캐나다는 주 코드가 필요해요')
  const c = await getCheckout(ctx.db, checkoutId)
  if (!c) throw new AppError('not_found', '결제창을 찾지 못했어요', 404)
  if (c.status === 'complete') throw new AppError('already_paid', '이미 결제가 끝났어요', 409)
  if (c.expires_at < ctx.now()) throw new AppError('expired', '결제창이 만료됐어요. 판매 페이지에서 다시 눌러 주세요', 410)
  if (c.seller_status !== 'approved') throw new AppError('seller_not_ready', '지금은 결제를 받을 수 없는 판매자예요', 403)
  const unchanged = (row: Record<string, any>) => !!row.tax_calculation && row.email === email && row.country === country
    && (row.postal ?? undefined) === postal && (row.region ?? undefined) === region && row.subtotal_cents === c.amount_cents
  const fresh = unchanged(c) ? undefined : await ctx.provider.tax(c.amount_cents, { country, postal, region })
  // The cap counts sales and payments started in the last hour, under a lock on the seller.
  const saved = await transaction(ctx.db, async (tx) => {
    await tx.query('select 1 from sellers where id = $1 for update', [c.seller_id])
    const row = (await one(tx, 'select * from checkouts where id = $1 for update', [c.id]))!
    const same = unchanged(row)
    const tax: number = same ? row.tax_cents : fresh!.amount
    const calculation: string = same ? row.tax_calculation : fresh!.calculationId
    const total: number = c.amount_cents + tax
    const month = (await one(tx, `select
        (select coalesce(sum(total_cents),0) from orders where seller_id = $1 and created_at >= date_trunc('month', $2::timestamptz))
      + (select coalesce(sum(total_cents),0) from checkouts where seller_id = $1 and status = 'processing' and id <> $3
           and payment_started_at > $2::timestamptz - interval '1 hour') as sum`, [c.seller_id, ctx.now(), c.id]))!
    if (overNewSellerCap(month.sum, total, c.approved_at ?? c.seller_created, ctx.now()))
      throw new AppError('over_limit', '이 판매자의 이번 달 판매 한도를 넘었어요', 403)
    const attempt: number = same ? row.payment_attempt : row.payment_attempt + 1
    await tx.query(`update checkouts set email=$2, country=$3, postal=$4, region=$5, subtotal_cents=$6, tax_cents=$7,
        total_cents=$8, tax_calculation=$9, payment_attempt=$10, payment_started_at=$11, status='processing' where id=$1`,
      [c.id, email, country, postal ?? null, region ?? null, c.amount_cents, tax, total, calculation, attempt, ctx.now()])
    return { same, tax, calculation, total, attempt, paymentId: row.provider_payment_id as string | null }
  })
  const answer = (payment: PaymentResult) => ({ payment, subtotal: c.amount_cents as number, tax: saved.tax, total: saved.total })
  let attempt = saved.attempt
  if (saved.paymentId) {
    const old = await ctx.provider.getPayment(saved.paymentId)
    // The provider's record must say what the buyer was just shown.
    if (saved.same && old.status !== 'failed' && old.amountCents === saved.total
      && old.metadata.email === email && old.metadata.country === country) return answer(old)
    if (old.status === 'succeeded' || old.status === 'processing')
      throw new AppError('already_paid', '앞서 시작한 결제가 처리되고 있어요', 409)
    await ctx.provider.cancelPayment(saved.paymentId).catch((error) => console.error('cancel failed', saved.paymentId, error))
    if (saved.same) attempt += 1 // A new key, or the provider returns the old payment again.
    await ctx.db.query('update checkouts set provider_payment_id = null, payment_attempt = $2 where id = $1', [c.id, attempt])
  }
  const payment = await ctx.provider.createPayment({
    amountCents: saved.total, email, save: c.interval !== null,
    idempotencyKey: `co_${c.id}_${attempt}`,
    metadata: { checkout_id: c.id, subtotal: String(c.amount_cents), tax: String(saved.tax), email, country, calculation: saved.calculation },
  })
  await ctx.db.query(`update checkouts set provider_payment_id=$2, provider_client_secret=$3 where id=$1 and status <> 'complete'`,
    [c.id, payment.paymentId, payment.clientSecret ?? null])
  return answer(payment)
}

export function licenseKey(): string {
  return randomUUID().toUpperCase()
}

/** Order, ledger and webhooks for one successful payment. Runs inside the caller's transaction. */
export async function recordSale(ctx: Context, tx: Tx, sale: {
  sellerId: string; customerId: string; priceId: string; paymentId: string; subtotal: number; tax: number
  checkoutId?: string; subscriptionId?: string; custom: object; calculation?: string; country: string; region?: string | null
}) {
  const seller = await one(tx, 'select approved_at, created_at from sellers where id = $1', [sale.sellerId])
  const total = sale.subtotal + sale.tax
  const split = splitSale({ totalCents: total, taxCents: sale.tax, soldAt: ctx.now(), sellerSince: seller!.approved_at ?? seller!.created_at })
  const order = (await one(tx, `insert into orders (seller_id, customer_id, price_id, checkout_id, subscription_id,
      provider_payment_id, subtotal_cents, tax_cents, total_cents, fee_cents, license_key, created_at, tax_calculation, country, region)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning *`,
    [sale.sellerId, sale.customerId, sale.priceId, sale.checkoutId ?? null, sale.subscriptionId ?? null,
      sale.paymentId, sale.subtotal, sale.tax, total, platformFee(total), licenseKey(), ctx.now(), sale.calculation ?? null, sale.country, sale.region ?? null]))!
  await receipt(tx, order)
  await post(tx, { sellerId: sale.sellerId, orderId: order.id, memo: 'sale' }, [
    { account: 'cash', amount: split.receivable },
    { account: 'tax_payable', amount: -split.taxPayable },
    { account: 'fee_revenue', amount: -split.platformFee },
    { account: 'seller', amount: -split.sellerHeld, availableAt: split.heldUntil },
    { account: 'reserve', amount: -split.sellerReserve, availableAt: split.reserveUntil },
  ], ctx.now())
  await enqueue(tx, sale.sellerId, 'order_created', { ...publicOrder(order), custom: sale.custom })
  await enqueue(tx, sale.sellerId, 'license_key_created', { order_id: order.id, key: order.license_key })
  return order
}

async function receipt(tx: Tx, order: Record<string, any>) {
  const info = (await one(tx, `select c.email, pr.name, s.name as seller from customers c, prices p, products pr, sellers s
    where c.id = $1 and p.id = $2 and pr.id = p.product_id and s.id = $3`, [order.customer_id, order.price_id, order.seller_id]))!
  await queueMail(tx, info.email, `[BlackPay] ${info.name} 영수증`,
    `${info.seller}의 상품 결제가 끝났어요.\n\n상품: ${info.name}\n합계: ${dollars(order.total_cents)} (세금 ${dollars(order.tax_cents)})\n주문 번호: ${order.id}\n라이선스 키: ${order.license_key}\n`)
}

export function publicOrder(o: Record<string, any>) {
  return {
    id: o.id, status: o.status, currency: 'USD', subtotal: o.subtotal_cents, tax: o.tax_cents, total: o.total_cents,
    refunded_amount: o.refunded_cents, subscription_id: o.subscription_id, created_at: o.created_at,
  }
}

/**
 * Turns a paid payment into an order. Safe to call any number of times, from the
 * return page and from the webhook. Returns undefined while the payment is not done.
 */
export async function completePayment(ctx: Context, paymentId: string) {
  const payment = await ctx.provider.getPayment(paymentId)
  if (payment.status !== 'succeeded') return undefined
  const m = payment.metadata
  // A renewal whose answer we never got.
  if (m.invoice_id) return settleInvoice(ctx, m.invoice_id, payment)
  if (!m.checkout_id) return undefined
  const done = await transaction(ctx.db, async (tx) => {
    const checkout = await one(tx, `select c.*, p.interval from checkouts c join prices p on p.id = c.price_id
      where c.id::text = $1 for update of c`, [m.checkout_id])
    if (!checkout) return undefined
    const existing = await one(tx, 'select * from orders where checkout_id = $1', [checkout.id])
    if (existing) {
      if (existing.provider_payment_id !== paymentId)
        await tx.query('insert into duplicate_payments (provider_payment_id, amount_cents) values ($1,$2) on conflict do nothing',
          [paymentId, payment.amountCents])
      return { order: existing, duplicate: existing.provider_payment_id !== paymentId }
    }
    const subtotal = Number(m.subtotal)
    const tax = Number(m.tax)
    if (subtotal + tax !== payment.amountCents) throw new AppError('amount_mismatch', 'payment amount does not match', 409)
    const customer = (await one(tx, `insert into customers (seller_id, email, country, postal, region) values ($1,$2,$3,$4,$5)
      on conflict (seller_id, email) do update set country = excluded.country, postal = excluded.postal, region = excluded.region
      returning id`, [checkout.seller_id, m.email, m.country, checkout.postal, checkout.region]))!
    let subscriptionId: string | undefined
    if (checkout.interval) {
      const start = ctx.now()
      const anchor = start.getUTCDate()
      const subscription = (await one(tx, `insert into subscriptions
          (seller_id, customer_id, price_id, status, current_period_start, current_period_end, billing_anchor_day, custom,
           provider_customer_id, provider_method_id, country, postal, region)
        values ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id, status, current_period_end`,
        [checkout.seller_id, customer.id, checkout.price_id, start, addPeriod(start, checkout.interval, anchor), anchor,
          checkout.custom, payment.customerId ?? null, payment.methodId ?? null, m.country, checkout.postal, checkout.region]))!
      subscriptionId = subscription.id
      await enqueue(tx, checkout.seller_id, 'subscription_created', { ...subscription, custom: checkout.custom })
    }
    const order = await recordSale(ctx, tx, {
      sellerId: checkout.seller_id, customerId: customer.id, priceId: checkout.price_id, paymentId,
      subtotal, tax, checkoutId: checkout.id, subscriptionId, custom: checkout.custom, calculation: m.calculation, country: m.country, region: checkout.region,
    })
    if (subscriptionId) await enqueue(tx, checkout.seller_id, 'subscription_payment_success', { subscription_id: subscriptionId, order_id: order.id })
    await tx.query(`update checkouts set status = 'complete' where id = $1`, [checkout.id])
    return { order, duplicate: false }
  })
  // A second payment for the same checkout is returned, outside the lock.
  if (done?.duplicate) await refundDuplicate(ctx, paymentId)
  return done?.order
}

export async function refundDuplicate(ctx: Context, paymentId: string) {
  const d = await one(ctx.db, 'select * from duplicate_payments where provider_payment_id = $1 and not refunded', [paymentId])
  if (!d) return
  const reference = `dup_${paymentId}`
  if (!(await ctx.provider.findRefund(paymentId, reference))) await ctx.provider.refund(paymentId, d.amount_cents, reference)
  await ctx.db.query('update duplicate_payments set refunded = true where provider_payment_id = $1', [paymentId])
}
