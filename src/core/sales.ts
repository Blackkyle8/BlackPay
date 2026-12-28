import { randomUUID } from 'node:crypto'
import { one, transaction, type Db, type Tx } from '../db.ts'
import { overNewSellerCap, platformFee, splitSale } from '../policy.ts'
import type { PaymentProvider, PaymentResult } from '../providers/types.ts'
import { AppError, dollars } from '../util.ts'
import { queueMail } from './mail.ts'
import { post } from './ledger.ts'
import { affiliateFor, askForNews, discountOff, usableDiscount } from './offers.ts'
import { addPeriod } from './period.ts'
import { settleInvoice } from './subscriptions.ts'
import { enqueue } from './webhooks.ts'

export interface Context { db: Db; provider: PaymentProvider; now: () => Date; publicUrl?: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function createCheckout(ctx: Context, sellerId: string, input: { priceId: string; email?: string; custom?: object; successUrl?: string; affiliate?: string }) {
  const price = await one(ctx.db, `select p.id from prices p join products pr on pr.id = p.product_id
    where p.id::text = $1 and pr.seller_id = $2 and p.active and pr.active`, [input.priceId, sellerId])
  if (!price) throw new AppError('not_found', '판매 중인 가격을 찾지 못했어요', 404)
  if (input.successUrl && !/^https?:\/\//.test(input.successUrl)) throw new AppError('bad_url', 'success_url 은 http(s) 주소여야 해요')
  const affiliate = await affiliateFor(ctx.db, sellerId, input.affiliate)
  return (await one(ctx.db, `insert into checkouts (seller_id, price_id, email, custom, success_url, expires_at, affiliate_id)
    values ($1,$2,$3,$4,$5,$6,$7) returning *`,
    [sellerId, price.id, input.email ?? null, JSON.stringify(input.custom ?? {}), input.successUrl ?? null,
      new Date(ctx.now().getTime() + 86_400_000), affiliate?.id ?? null]))!
}

export async function getCheckout(db: Tx, id: string) {
  return one(db, `select c.*, p.amount_cents, p.interval, p.trial_days, pr.name as product_name, pr.description,
      s.name as seller_name, s.status as seller_status, s.approved_at, s.created_at as seller_created
    from checkouts c join prices p on p.id = c.price_id join products pr on pr.id = p.product_id
    join sellers s on s.id = c.seller_id where c.id::text = $1`, [id])
}

const REGIONS: Record<string, string[]> = {
  US: 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '),
  CA: 'AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '),
}

export interface Buyer { email: string; country: string; postal?: string; region?: string; code?: string; marketing?: boolean }

export async function checkBuyer(ctx: Context, checkoutId: string, input: Buyer) {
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
  return { c, email, country, postal, region }
}

/**
 * Works out tax and total for this buyer and opens a payment for that amount. The
 * same details give the same payment again, so reload and retry are safe.
 */
export async function startPayment(ctx: Context, checkoutId: string, input: Buyer) {
  const { c, email, country, postal, region } = await checkBuyer(ctx, checkoutId, input)
  if (c.trial_days && !(await hadBefore(ctx.db, c.price_id, email))) throw new AppError('trial', '무료 체험 상품이에요', 409)
  // Looked at before the page's details are overwritten: a payment already made keeps what it was made with.
  const open = (await one(ctx.db, 'select provider_payment_id from checkouts where id = $1', [c.id]))!.provider_payment_id
  if (open && ['succeeded', 'processing'].includes((await ctx.provider.getPayment(open)).status))
    throw new AppError('already_paid', '앞서 시작한 결제가 처리되고 있어요', 409)
  const found = input.code?.trim()
    ? await transaction(ctx.db, (tx) => usableDiscount(tx, c.seller_id, input.code!, c.id, ctx.now())) : undefined
  const off = discountOff(c.amount_cents, found as any)
  const amount: number = c.amount_cents - off
  const unchanged = (row: Record<string, any>) => !!row.tax_calculation && row.email === email && row.country === country
    && (row.postal ?? undefined) === postal && (row.region ?? undefined) === region && row.subtotal_cents === amount
    && (row.discount_id ?? undefined) === found?.id
  const fresh = unchanged(c) ? undefined : await ctx.provider.tax(amount, { country, postal, region })
  // The cap counts sales and payments started in the last hour, under a lock on the seller.
  const saved = await transaction(ctx.db, async (tx) => {
    await tx.query('select 1 from sellers where id = $1 for update', [c.seller_id])
    const row = (await one(tx, 'select * from checkouts where id = $1 for update', [c.id]))!
    const same = unchanged(row)
    const tax: number = same ? row.tax_cents : fresh!.amount
    const calculation: string = same ? row.tax_calculation : fresh!.calculationId
    const total: number = amount + tax
    if (found) await usableDiscount(tx, c.seller_id, found.code, c.id, ctx.now())
    const month = (await one(tx, `select
        (select coalesce(sum(total_cents),0) from orders where seller_id = $1 and created_at >= date_trunc('month', $2::timestamptz))
      + (select coalesce(sum(total_cents),0) from checkouts where seller_id = $1 and status = 'processing' and id <> $3
           and payment_started_at > $2::timestamptz - interval '1 hour') as sum`, [c.seller_id, ctx.now(), c.id]))!
    if (overNewSellerCap(month.sum, total, c.approved_at ?? c.seller_created, ctx.now()))
      throw new AppError('over_limit', '이 판매자의 이번 달 판매 한도를 넘었어요', 403)
    const attempt: number = same ? row.payment_attempt : row.payment_attempt + 1
    await tx.query(`update checkouts set email=$2, country=$3, postal=$4, region=$5, subtotal_cents=$6, tax_cents=$7,
        total_cents=$8, tax_calculation=$9, payment_attempt=$10, payment_started_at=$11, status='processing',
        discount_id=$12, discount_cents=$13, marketing=$14 where id=$1`,
      [c.id, email, country, postal ?? null, region ?? null, amount, tax, total, calculation, attempt, ctx.now(), found?.id ?? null, off, !!input.marketing])
    return { same, tax, calculation, total, attempt, paymentId: row.provider_payment_id as string | null }
  })
  const answer = (payment: PaymentResult) => ({ payment, subtotal: amount, discount: off, forever: !!found?.forever, tax: saved.tax, total: saved.total })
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
    metadata: { checkout_id: c.id, subtotal: String(amount), discount: found?.id ?? '', off: String(off), marketing: input.marketing ? 'yes' : '', tax: String(saved.tax), email, country, calculation: saved.calculation },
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
  discount?: number; affiliateId?: string | null
}) {
  // A subscription keeps one license key for as long as it lives.
  const key = sale.subscriptionId
    ? (await one(tx, 'update subscriptions set license_key = coalesce(license_key, $2) where id = $1 returning license_key',
      [sale.subscriptionId, licenseKey()]))!.license_key
    : licenseKey()
  const affiliate = sale.affiliateId ? await one(tx, 'select percent from affiliates where id = $1', [sale.affiliateId]) : undefined
  const seller = await one(tx, 'select approved_at, created_at from sellers where id = $1', [sale.sellerId])
  const total = sale.subtotal + sale.tax
  const split = splitSale({ totalCents: total, taxCents: sale.tax, soldAt: ctx.now(), sellerSince: seller!.approved_at ?? seller!.created_at })
  const order = (await one(tx, `insert into orders (seller_id, customer_id, price_id, checkout_id, subscription_id,
      provider_payment_id, subtotal_cents, tax_cents, total_cents, fee_cents, license_key, created_at, tax_calculation, country, region,
      discount_cents, affiliate_id, affiliate_cents) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning *`,
    [sale.sellerId, sale.customerId, sale.priceId, sale.checkoutId ?? null, sale.subscriptionId ?? null,
      sale.paymentId, sale.subtotal, sale.tax, total, platformFee(total), key, ctx.now(), sale.calculation ?? null, sale.country, sale.region ?? null,
      sale.discount ?? 0, affiliate ? sale.affiliateId : null, affiliate ? Math.round((sale.subtotal * affiliate.percent) / 100) : 0]))!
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
    `${info.seller}의 상품 결제가 끝났어요.\n\n상품: ${info.name}\n합계: ${dollars(order.total_cents)} (세금 ${dollars(order.tax_cents)})\n주문 번호: ${order.id}\n라이선스 키: ${order.license_key}\n파일 상품은 BlackPay의 '내 주문 찾기'에서 내려받을 수 있어요.\n`)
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
    checkout.discount_id = m.discount || null
    checkout.discount_cents = Number(m.off || 0)
    await keptAsBuyer(ctx, tx, { ...checkout, marketing: m.marketing === 'yes' }, customer.id)
    let subscriptionId: string | undefined
    if (checkout.interval) {
      const start = ctx.now()
      const anchor = start.getUTCDate()
      const subscription = (await one(tx, `insert into subscriptions
          (seller_id, customer_id, price_id, status, current_period_start, current_period_end, billing_anchor_day, custom,
           provider_customer_id, provider_method_id, country, postal, region, checkout_id, discount_id, affiliate_id)
        values ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,
          (select id from discounts where id = $14 and forever),$15) returning id, status, current_period_end`,
        [checkout.seller_id, customer.id, checkout.price_id, start, addPeriod(start, checkout.interval, anchor), anchor,
          checkout.custom, payment.customerId ?? null, payment.methodId ?? null, m.country, checkout.postal, checkout.region,
          checkout.id, checkout.discount_id, checkout.affiliate_id]))!
      subscriptionId = subscription.id
      await enqueue(tx, checkout.seller_id, 'subscription_created', { ...subscription, custom: checkout.custom })
    }
    const order = await recordSale(ctx, tx, {
      sellerId: checkout.seller_id, customerId: customer.id, priceId: checkout.price_id, paymentId,
      subtotal, tax, checkoutId: checkout.id, subscriptionId, custom: checkout.custom, calculation: m.calculation, country: m.country, region: checkout.region,
      discount: checkout.discount_cents, affiliateId: checkout.affiliate_id,
    })
    if (subscriptionId) await enqueue(tx, checkout.seller_id, 'subscription_payment_success', { subscription_id: subscriptionId, order_id: order.id })
    await tx.query(`update checkouts set status = 'complete' where id = $1`, [checkout.id])
    return { order, duplicate: false }
  })
  // A second payment for the same checkout is returned, outside the lock.
  if (done?.duplicate) await refundDuplicate(ctx, paymentId)
  return done?.order
}

/** Counts the discount and remembers a yes to news, once per finished checkout. */
async function keptAsBuyer(ctx: Context, tx: Tx, checkout: Record<string, any>, customerId: string) {
  if (checkout.discount_id) await tx.query('update discounts set uses = uses + 1 where id = $1', [checkout.discount_id])
  if (checkout.marketing) await askForNews(ctx, tx, customerId)
}

/** Saves a card without charging it. The first charge comes when the trial ends. */
export async function startTrial(ctx: Context, checkoutId: string, input: Buyer) {
  const { c, email, country, postal, region } = await checkBuyer(ctx, checkoutId, input)
  if (!c.trial_days) throw new AppError('no_trial', '무료 체험이 없는 상품이에요', 409)
  const found = input.code?.trim()
    ? await transaction(ctx.db, (tx) => usableDiscount(tx, c.seller_id, input.code!, c.id, ctx.now())) : undefined
  await oneTrialEach(ctx.db, c.price_id, email)
  const setup = await ctx.provider.createTrialSetup(email, `tr_${c.id}_${email}`)
  const off = discountOff(c.amount_cents, found as any)
  await ctx.db.query(`update checkouts set email=$2, country=$3, postal=$4, region=$5, discount_id=$6, discount_cents=$7,
      marketing=$8, setup_id=$9, setup_secret=$10, setup_customer_id=$11, payment_started_at=$12 where id=$1 and status <> 'complete'`,
    [c.id, email, country, postal ?? null, region ?? null, found?.id ?? null, off, !!input.marketing, setup.setupId, setup.clientSecret, setup.customerId, ctx.now()])
  return { setup, amount: (c.amount_cents - off) as number, after: (found?.forever ? c.amount_cents - off : c.amount_cents) as number }
}

export const hadBefore = async (db: Tx, priceId: string, email: string) => !!(await one(db, `select 1 from subscriptions s
  join customers k on k.id = s.customer_id join prices p on p.id = s.price_id
  where k.email = $2 and p.product_id = (select product_id from prices where id = $1)`, [priceId, email.trim().toLowerCase()]))

async function oneTrialEach(db: Tx, priceId: string, email: string) {
  if (await hadBefore(db, priceId, email))
    throw new AppError('had_trial', '이 상품은 이미 이용한 적이 있어서 무료 체험을 할 수 없어요', 409)
}

/** Safe to call again: the checkout makes one subscription at most. */
export async function completeTrial(ctx: Context, checkoutId: string, setupId: string) {
  const c = await getCheckout(ctx.db, checkoutId)
  if (!c) throw new AppError('not_found', '결제창을 찾지 못했어요', 404)
  const done = await one(ctx.db, 'select * from subscriptions where checkout_id = $1', [c.id])
  if (done) return done
  if (!c.trial_days || !c.setup_id || c.setup_id !== setupId) throw new AppError('card_failed', '카드를 저장하지 못했어요. 다시 해 주세요')
  const setup = await ctx.provider.getSetup(setupId)
  if (!setup.succeeded || setup.customerId !== c.setup_customer_id || !setup.methodId)
    throw new AppError('card_failed', '카드를 저장하지 못했어요. 다시 해 주세요')
  return transaction(ctx.db, async (tx) => {
    const checkout = (await one(tx, 'select * from checkouts where id = $1 for update', [c.id]))!
    const existing = await one(tx, 'select * from subscriptions where checkout_id = $1', [checkout.id])
    if (existing) return existing
    const customer = (await one(tx, `insert into customers (seller_id, email, country, postal, region) values ($1,$2,$3,$4,$5)
      on conflict (seller_id, email) do update set country = excluded.country, postal = excluded.postal, region = excluded.region
      returning id`, [checkout.seller_id, checkout.email, checkout.country, checkout.postal, checkout.region]))!
    await oneTrialEach(tx, checkout.price_id, checkout.email)
    const code = checkout.discount_id ? await one(tx, 'select max_uses, uses from discounts where id = $1 for update', [checkout.discount_id]) : undefined
    if (code?.max_uses && code.uses >= code.max_uses) throw new AppError('used_up', '할인 코드를 다 썼어요')
    await keptAsBuyer(ctx, tx, checkout, customer.id)
    const start = ctx.now()
    const end = new Date(start.getTime() + c.trial_days * 86_400_000)
    const s = (await one(tx, `insert into subscriptions (seller_id, customer_id, price_id, status, current_period_start, current_period_end,
        trial_ends_at, billing_anchor_day, custom, provider_customer_id, provider_method_id, country, postal, region, checkout_id,
        discount_id, discount_once, affiliate_id, license_key)
      values ($1,$2,$3,'trialing',$4,$5,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
        coalesce((select not forever from discounts where id = $14), false),$15,$16) returning *`,
      [checkout.seller_id, customer.id, checkout.price_id, start, end, end.getUTCDate(), checkout.custom, setup.customerId, setup.methodId,
        checkout.country, checkout.postal, checkout.region, checkout.id, checkout.discount_id, checkout.affiliate_id, licenseKey()]))!
    await tx.query(`update checkouts set status = 'complete' where id = $1`, [checkout.id])
    await enqueue(tx, s.seller_id, 'subscription_created', { id: s.id, status: s.status, trial_ends_at: end, custom: checkout.custom })
    await enqueue(tx, s.seller_id, 'license_key_created', { subscription_id: s.id, key: s.license_key })
    await queueMail(tx, checkout.email, `[BlackPay] ${c.product_name} 무료 체험이 시작됐어요`,
      `${end.toISOString().slice(0, 10)}에 첫 결제가 돼요. 그 전에 해지하면 결제되지 않아요.\n라이선스 키: ${s.license_key}\n`)
    return s
  })
}

export async function refundDuplicate(ctx: Context, paymentId: string) {
  const d = await one(ctx.db, 'select * from duplicate_payments where provider_payment_id = $1 and not refunded', [paymentId])
  if (!d) return
  const reference = `dup_${paymentId}`
  if (!(await ctx.provider.findRefund(paymentId, reference))) await ctx.provider.refund(paymentId, d.amount_cents, reference)
  await ctx.db.query('update duplicate_payments set refunded = true where provider_payment_id = $1', [paymentId])
}
