import { one, rows, transaction } from '../db.ts'
import { AppError, dollars } from '../util.ts'
import { queueMail } from './mail.ts'
import type { PaymentResult } from '../providers/types.ts'
import { addPeriod } from './period.ts'
import { recordSale, type Context } from './sales.ts'
import { enqueue } from './webhooks.ts'

const RETRY_DAYS = 3
const MAX_ATTEMPTS = 3
const DAY = 86_400_000

/** Charges what is due. Each subscription is claimed first, so two workers never charge it twice. */
export async function renewDue(ctx: Context) {
  const now = ctx.now()
  // Not while a charge is still being settled: it may yet pay for the next period.
  const ended = await rows(ctx.db, `update subscriptions s set status = 'expired'
    where s.status = 'cancelled' and s.current_period_end <= $1
      and not exists (select 1 from invoices i where i.subscription_id = s.id and i.status = 'open' and i.attempted_at is not null)
    returning id, seller_id, status`, [now])
  for (const s of ended) await enqueue(ctx.db, s.seller_id, 'subscription_expired', s)
  await settleStragglers(ctx)
  // After a long stop (seller suspended, server down) the missed periods are not billed.
  // Ten days is past the last card retry.
  const moved = await rows(ctx.db, `update subscriptions s set current_period_end = $1::timestamptz, attempts = 0,
      billing_anchor_day = extract(day from $1::timestamptz at time zone 'UTC')
    from sellers x where x.id = s.seller_id and x.status = 'approved' and s.status in ('active','past_due')
      and s.current_period_end < $1::timestamptz - interval '10 days'
      and not exists (select 1 from invoices i where i.subscription_id = s.id and i.status = 'open' and i.attempted_at is not null)
    returning s.id`, [now])
  if (moved.length) await ctx.db.query(`update invoices set status = 'failed' where status = 'open' and attempted_at is null
    and subscription_id = any($1::uuid[])`, [moved.map((m) => m.id)])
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

/** A charge may have gone through after its subscription stopped being billed. Find and book it. */
async function settleStragglers(ctx: Context) {
  const open = await rows(ctx.db, `select i.id, i.provider_payment_id, s.provider_customer_id from invoices i
    join subscriptions s on s.id = i.subscription_id join sellers x on x.id = s.seller_id
    where i.status = 'open' and i.attempted_at < $1::timestamptz - interval '10 minutes'
      and (s.status not in ('active','past_due') or x.status <> 'approved') limit 50`, [ctx.now()])
  for (const invoice of open) {
    try {
      const payment = invoice.provider_payment_id ? await ctx.provider.getPayment(invoice.provider_payment_id)
        : await ctx.provider.findInvoicePayment(invoice.provider_customer_id, invoice.id)
      if (payment?.status === 'succeeded') await settleInvoice(ctx, invoice.id, payment)
      else if (payment?.status !== 'processing') await ctx.db.query(`update invoices set status = 'failed' where id = $1`, [invoice.id])
    } catch (error) {
      console.error('invoice check failed', invoice.id, error)
    }
  }
}

async function renewOne(ctx: Context, s: Record<string, any>) {
  const info = (await one(ctx.db, `select p.amount_cents, c.email from prices p, customers c where p.id = $1 and c.id = $2`,
    [s.price_id, s.customer_id]))!
  await ctx.db.query(`insert into invoices (subscription_id, period_start) values ($1,$2) on conflict do nothing`, [s.id, s.current_period_end])
  const invoice = (await one(ctx.db, 'select * from invoices where subscription_id = $1 and period_start = $2', [s.id, s.current_period_end]))!
  if (invoice.status === 'paid') return
  // A charge that was still in flight is looked up, not made again. The same if an
  // earlier run may have charged and died: the provider forgets idempotency keys.
  let payment = invoice.provider_payment_id ? await ctx.provider.getPayment(invoice.provider_payment_id)
    : invoice.attempted_at ? await ctx.provider.findInvoicePayment(s.provider_customer_id, invoice.id) : undefined
  if (!payment) {
    // Saved before charging, so a retry sends the very same request.
    let { tax_cents: tax, tax_calculation: calculation } = invoice
    if (!calculation) {
      const made = await ctx.provider.tax(info.amount_cents, { country: s.country, postal: s.postal ?? undefined, region: s.region ?? undefined })
      tax = made.amount
      calculation = made.calculationId
    }
    await ctx.db.query('update invoices set attempted_at = $2, tax_cents = $3, tax_calculation = $4 where id = $1',
      [invoice.id, ctx.now(), tax, calculation])
    try {
      payment = await ctx.provider.chargeSaved({
        amountCents: info.amount_cents + tax, email: info.email, save: false,
        idempotencyKey: `inv_${invoice.id}_${s.attempts}`, customerId: s.provider_customer_id, methodId: s.provider_method_id,
        metadata: { invoice_id: invoice.id, subtotal: String(info.amount_cents), tax: String(tax), calculation },
      })
    } catch (error) {
      // A card the provider refuses outright counts as a failed payment.
      if (!(error instanceof AppError && error.code === 'provider_rejected')) throw error
      payment = { paymentId: '', status: 'failed', amountCents: 0, metadata: {} }
    }
  }
  if (payment.status === 'processing') {
    await ctx.db.query('update invoices set provider_payment_id = $2 where id = $1', [invoice.id, payment.paymentId])
    return
  }
  await settleInvoice(ctx, invoice.id, payment)
}

/** Books what became of a renewal charge. Safe to call again for the same invoice. */
export async function settleInvoice(ctx: Context, invoiceId: string, payment: PaymentResult) {
  return transaction(ctx.db, async (tx) => {
    const invoice = await one(tx, 'select * from invoices where id::text = $1 for update', [invoiceId])
    if (!invoice) return undefined
    if (invoice.status === 'paid') return one(tx, 'select * from orders where id = $1', [invoice.order_id])
    const s = (await one(tx, `select s.*, p.interval, c.email from subscriptions s join prices p on p.id = s.price_id
      join customers c on c.id = s.customer_id where s.id = $1 for update of s`, [invoice.subscription_id]))!
    if (payment.status === 'succeeded') {
      const order = await recordSale(ctx, tx, {
        sellerId: s.seller_id, customerId: s.customer_id, priceId: s.price_id, paymentId: payment.paymentId,
        subtotal: Number(payment.metadata.subtotal), tax: Number(payment.metadata.tax), subscriptionId: s.id, custom: s.custom, calculation: payment.metadata.calculation, country: s.country, region: s.region,
      })
      await tx.query(`update invoices set status = 'paid', order_id = $2 where id = $1`, [invoice.id, order.id])
      if (s.current_period_end.getTime() === invoice.period_start.getTime()) {
        await tx.query(`update subscriptions set status = case when status = 'past_due' then 'active' else status end,
            attempts = 0, next_attempt_at = null, current_period_start = current_period_end, current_period_end = $2 where id = $1`,
          [s.id, addPeriod(s.current_period_end, s.interval, s.billing_anchor_day)])
      }
      await enqueue(tx, s.seller_id, 'subscription_payment_success', { subscription_id: s.id, order_id: order.id })
      return order
    }
    if (s.status !== 'active' && s.status !== 'past_due') return undefined
    const attempts = s.attempts + 1
    const gone = attempts >= MAX_ATTEMPTS
    await tx.query(`update subscriptions set status = $2, attempts = $3, next_attempt_at = $4 where id = $1`,
      [s.id, gone ? 'expired' : 'past_due', attempts, gone ? null : new Date(ctx.now().getTime() + RETRY_DAYS * DAY)])
    await tx.query(`update invoices set status = $2, provider_payment_id = null, attempted_at = null, tax_calculation = null where id = $1`,
      [invoice.id, gone ? 'failed' : 'open'])
    await queueMail(tx, s.email, '[BlackPay] 구독 결제가 실패했어요',
      gone ? '여러 번 실패해서 구독이 끝났어요.\n' : `카드를 확인해 주세요. ${RETRY_DAYS}일 뒤 다시 결제해요. 내 주문 페이지에서 카드를 바꿀 수 있어요.\n`)
    await enqueue(tx, s.seller_id, 'subscription_payment_failed', { subscription_id: s.id, attempts })
    if (gone) await enqueue(tx, s.seller_id, 'subscription_expired', { id: s.id, status: 'expired' })
    return undefined
  })
}

/** Tells buyers three days before a renewal charges them. Once per period. */
export async function noticeRenewals(ctx: Context) {
  return transaction(ctx.db, async (tx) => {
    const due = await rows(tx, `update subscriptions s set noticed_period_end = s.current_period_end
      from customers c, prices p, products pr
      where c.id = s.customer_id and p.id = s.price_id and pr.id = p.product_id and s.status = 'active'
        and s.current_period_end > $1 and s.current_period_end <= $1::timestamptz + interval '3 days'
        and s.noticed_period_end is distinct from s.current_period_end
      returning c.email, pr.name, p.amount_cents, s.current_period_end`, [ctx.now()])
    for (const s of due)
      await queueMail(tx, s.email, `[BlackPay] ${s.name} 구독이 곧 결제돼요`,
        `${s.current_period_end.toISOString().slice(0, 10)}에 ${dollars(s.amount_cents)}(세금 별도)가 결제돼요. 내 주문 페이지에서 해지할 수 있어요.\n`)
    return due.length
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
