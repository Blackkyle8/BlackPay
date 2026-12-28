import { one, rows, transaction } from '../db.ts'
import { AppError } from '../util.ts'
import { addPeriod } from './period.ts'
import { recordSale, type Context } from './sales.ts'
import { enqueue } from './webhooks.ts'

const RETRY_DAYS = 3
const MAX_ATTEMPTS = 3
const DAY = 86_400_000

/** Charges what is due. Each subscription is claimed first, so two workers never charge it twice. */
export async function renewDue(ctx: Context) {
  const now = ctx.now()
  const ended = await rows(ctx.db, `update subscriptions set status = 'expired'
    where status = 'cancelled' and current_period_end <= $1 returning id, seller_id, status`, [now])
  for (const s of ended) await enqueue(ctx.db, s.seller_id, 'subscription_expired', s)
  const due = await rows(ctx.db, `update subscriptions set next_attempt_at = $1::timestamptz + interval '1 hour'
    where id in (select s.id from subscriptions s join sellers x on x.id = s.seller_id
      where s.status in ('active','past_due') and x.status = 'approved' and s.current_period_end <= $1
        and (s.next_attempt_at is null or s.next_attempt_at <= $1)
      limit 50 for update of s skip locked)
    returning *`, [now])
  for (const s of due) {
    try {
      await renewOne(ctx, s)
    } catch (error) {
      console.error('renewal failed', s.id, error)
    }
  }
  return due.length
}

async function renewOne(ctx: Context, s: Record<string, any>) {
  const info = (await one(ctx.db, `select p.amount_cents, p.interval, c.email, c.country, c.provider_customer_id, c.provider_method_id
    from prices p, customers c where p.id = $1 and c.id = $2`, [s.price_id, s.customer_id]))!
  await ctx.db.query(`insert into invoices (subscription_id, period_start) values ($1,$2) on conflict do nothing`, [s.id, s.current_period_end])
  const invoice = (await one(ctx.db, 'select * from invoices where subscription_id = $1 and period_start = $2', [s.id, s.current_period_end]))!
  if (invoice.status === 'paid') return
  const tax = await ctx.provider.tax(info.amount_cents, info.country)
  // A charge that was still in flight is looked up, not made again.
  const payment = invoice.provider_payment_id ? await ctx.provider.getPayment(invoice.provider_payment_id) : await ctx.provider.chargeSaved({
    amountCents: info.amount_cents + tax, email: info.email, save: false,
    idempotencyKey: `inv_${invoice.id}_${s.attempts}`, customerId: info.provider_customer_id, methodId: info.provider_method_id,
    metadata: { invoice_id: invoice.id, subtotal: String(info.amount_cents), tax: String(tax) },
  })
  if (payment.status === 'processing') {
    await ctx.db.query('update invoices set provider_payment_id = $2 where id = $1', [invoice.id, payment.paymentId])
    return
  }
  await transaction(ctx.db, async (tx) => {
    const locked = (await one(tx, 'select status from invoices where id = $1 for update', [invoice.id]))!
    if (locked.status === 'paid') return
    if (payment.status === 'succeeded') {
      const order = await recordSale(ctx, tx, {
        sellerId: s.seller_id, customerId: s.customer_id, priceId: s.price_id, paymentId: payment.paymentId,
        subtotal: Number(payment.metadata.subtotal), tax: Number(payment.metadata.tax), subscriptionId: s.id, custom: s.custom,
      })
      await tx.query(`update invoices set status = 'paid', order_id = $2 where id = $1`, [invoice.id, order.id])
      await tx.query(`update subscriptions set status = 'active', attempts = 0, next_attempt_at = null,
          current_period_start = current_period_end, current_period_end = $2 where id = $1`,
        [s.id, addPeriod(s.current_period_end, info.interval, s.billing_anchor_day)])
      await enqueue(tx, s.seller_id, 'subscription_payment_success', { subscription_id: s.id, order_id: order.id })
      return
    }
    const attempts = s.attempts + 1
    const gone = attempts >= MAX_ATTEMPTS
    await tx.query(`update subscriptions set status = $2, attempts = $3, next_attempt_at = $4 where id = $1`,
      [s.id, gone ? 'expired' : 'past_due', attempts, gone ? null : new Date(ctx.now().getTime() + RETRY_DAYS * DAY)])
    await tx.query(`update invoices set status = $2, provider_payment_id = null where id = $1`, [invoice.id, gone ? 'failed' : 'open'])
    await enqueue(tx, s.seller_id, 'subscription_payment_failed', { subscription_id: s.id, attempts })
    if (gone) await enqueue(tx, s.seller_id, 'subscription_expired', { id: s.id, status: 'expired' })
  })
}

/** Cancel keeps access until the period ends; resume undoes it before then. */
export async function setCancelled(ctx: Context, subscriptionId: string, scope: { sellerId?: string; customerId?: string }, cancelled: boolean) {
  const s = await one(ctx.db, `update subscriptions set status = $2
    where id::text = $1 and ($3::uuid is null or seller_id = $3) and ($4::uuid is null or customer_id = $4)
      and ${cancelled ? `status in ('active','past_due')` : `status = 'cancelled' and current_period_end > $5`}
    returning id, seller_id, status, current_period_end`,
    [subscriptionId, cancelled ? 'cancelled' : 'active', scope.sellerId ?? null, scope.customerId ?? null, ...(cancelled ? [] : [ctx.now()])])
  if (!s) throw new AppError('not_found', '바꿀 수 있는 구독을 찾지 못했어요', 404)
  await enqueue(ctx.db, s.seller_id, cancelled ? 'subscription_cancelled' : 'subscription_resumed', s)
  return s
}
