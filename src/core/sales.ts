import { randomUUID } from 'node:crypto'
import { one, transaction, type Db, type Tx } from '../db.ts'
import { overNewSellerCap, platformFee, splitSale } from '../policy.ts'
import type { PaymentProvider } from '../providers/types.ts'
import { AppError } from '../util.ts'
import { post } from './ledger.ts'
import { addPeriod } from './period.ts'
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

/** Works out tax and total for this buyer and opens a payment for that amount. */
export async function startPayment(ctx: Context, checkoutId: string, input: { email: string; country: string }) {
  const email = input.email.trim().toLowerCase()
  const country = input.country.trim().toUpperCase()
  if (!EMAIL.test(email)) throw new AppError('bad_email', '메일 주소를 확인해 주세요')
  if (!/^[A-Z]{2}$/.test(country)) throw new AppError('bad_country', '나라를 골라 주세요')
  const c = await getCheckout(ctx.db, checkoutId)
  if (!c) throw new AppError('not_found', '결제창을 찾지 못했어요', 404)
  if (c.status === 'complete') throw new AppError('already_paid', '이미 결제가 끝났어요', 409)
  if (c.expires_at < ctx.now()) throw new AppError('expired', '결제창이 만료됐어요. 판매 페이지에서 다시 눌러 주세요', 410)
  if (c.seller_status !== 'approved') throw new AppError('seller_not_ready', '지금은 결제를 받을 수 없는 판매자예요', 403)
  const tax = await ctx.provider.tax(c.amount_cents, country)
  const total = c.amount_cents + tax
  const month = await one(ctx.db, `select coalesce(sum(total_cents),0) as sum from orders
    where seller_id = $1 and created_at >= date_trunc('month', $2::timestamptz)`, [c.seller_id, ctx.now()])
  if (overNewSellerCap(month!.sum, total, c.approved_at ?? c.seller_created, ctx.now()))
    throw new AppError('over_limit', '이 판매자의 이번 달 판매 한도를 넘었어요', 403)
  const payment = await ctx.provider.createPayment({
    amountCents: total, email, save: c.interval !== null,
    idempotencyKey: `co_${c.id}_${total}_${country}_${Buffer.from(email).toString('base64url')}`,
    metadata: { checkout_id: c.id, subtotal: String(c.amount_cents), tax: String(tax), email, country },
  })
  await ctx.db.query(`update checkouts set email=$2, country=$3, subtotal_cents=$4, tax_cents=$5, total_cents=$6,
      provider_payment_id=$7, provider_client_secret=$8, status='processing' where id=$1 and status <> 'complete'`,
    [c.id, email, country, c.amount_cents, tax, total, payment.paymentId, payment.clientSecret ?? null])
  return { payment, subtotal: c.amount_cents as number, tax, total }
}

export function licenseKey(): string {
  return randomUUID().toUpperCase()
}

/** Order, ledger and webhooks for one successful payment. Runs inside the caller's transaction. */
export async function recordSale(ctx: Context, tx: Tx, sale: {
  sellerId: string; customerId: string; priceId: string; paymentId: string; subtotal: number; tax: number
  checkoutId?: string; subscriptionId?: string; custom: object
}) {
  const seller = await one(tx, 'select approved_at, created_at from sellers where id = $1', [sale.sellerId])
  const total = sale.subtotal + sale.tax
  const split = splitSale({ totalCents: total, taxCents: sale.tax, soldAt: ctx.now(), sellerSince: seller!.approved_at ?? seller!.created_at })
  const order = (await one(tx, `insert into orders (seller_id, customer_id, price_id, checkout_id, subscription_id,
      provider_payment_id, subtotal_cents, tax_cents, total_cents, fee_cents, license_key, created_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
    [sale.sellerId, sale.customerId, sale.priceId, sale.checkoutId ?? null, sale.subscriptionId ?? null,
      sale.paymentId, sale.subtotal, sale.tax, total, platformFee(total), licenseKey(), ctx.now()]))!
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
  if (!m.checkout_id) return undefined
  return transaction(ctx.db, async (tx) => {
    const checkout = await one(tx, `select c.*, p.interval from checkouts c join prices p on p.id = c.price_id
      where c.id::text = $1 for update of c`, [m.checkout_id])
    if (!checkout) return undefined
    const existing = await one(tx, 'select * from orders where checkout_id = $1', [checkout.id])
    if (existing) {
      // A second payment for the same checkout (the buyer changed details mid-way) is returned.
      if (existing.provider_payment_id !== paymentId) await ctx.provider.refund(paymentId, payment.amountCents, `dup_${paymentId}`)
      return existing
    }
    const subtotal = Number(m.subtotal)
    const tax = Number(m.tax)
    if (subtotal + tax !== payment.amountCents) throw new AppError('amount_mismatch', 'payment amount does not match', 409)
    const customer = (await one(tx, `insert into customers (seller_id, email, country, provider_customer_id, provider_method_id)
      values ($1,$2,$3,$4,$5) on conflict (seller_id, email) do update set country = excluded.country,
        provider_customer_id = coalesce(excluded.provider_customer_id, customers.provider_customer_id),
        provider_method_id = coalesce(excluded.provider_method_id, customers.provider_method_id)
      returning id`, [checkout.seller_id, m.email, m.country, payment.customerId ?? null, payment.methodId ?? null]))!
    let subscriptionId: string | undefined
    if (checkout.interval) {
      const start = ctx.now()
      const anchor = start.getUTCDate()
      const subscription = (await one(tx, `insert into subscriptions
          (seller_id, customer_id, price_id, status, current_period_start, current_period_end, billing_anchor_day, custom)
        values ($1,$2,$3,'active',$4,$5,$6,$7) returning id, status, current_period_end`,
        [checkout.seller_id, customer.id, checkout.price_id, start, addPeriod(start, checkout.interval, anchor), anchor, checkout.custom]))!
      subscriptionId = subscription.id
      await enqueue(tx, checkout.seller_id, 'subscription_created', { ...subscription, custom: checkout.custom })
    }
    const order = await recordSale(ctx, tx, {
      sellerId: checkout.seller_id, customerId: customer.id, priceId: checkout.price_id, paymentId,
      subtotal, tax, checkoutId: checkout.id, subscriptionId, custom: checkout.custom,
    })
    if (subscriptionId) await enqueue(tx, checkout.seller_id, 'subscription_payment_success', { subscription_id: subscriptionId, order_id: order.id })
    await tx.query(`update checkouts set status = 'complete' where id = $1`, [checkout.id])
    return order
  })
}
