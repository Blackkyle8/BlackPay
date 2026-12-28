import { one, rows, transaction, type Tx } from '../db.ts'
import policy from '../../config/policy.json' with { type: 'json' }
import { AppError } from '../util.ts'
import { post } from './ledger.ts'
import { publicOrder, type Context } from './sales.ts'
import { enqueue } from './webhooks.ts'

/** The tax part of `amount`, rounded so that refunding everything returns exactly the tax taken. */
const taxPart = (order: Record<string, any>, from: number, amount: number) =>
  Math.round((order.tax_cents * (from + amount)) / order.total_cents) - Math.round((order.tax_cents * from) / order.total_cents)

/**
 * Our fee is not returned on a refund; the seller bears the whole amount less tax.
 * The refund is written down as pending before the provider is asked, so a crash or
 * a lost answer never leaves money moved without a row to finish.
 */
export async function refund(ctx: Context, orderId: string, input: { amount?: number; key: string; sellerId?: string }) {
  const step = await transaction(ctx.db, async (tx) => {
    const order = await one(tx, `select * from orders where id::text = $1 and ($2::uuid is null or seller_id = $2) for update`,
      [orderId, input.sellerId ?? null])
    if (!order) throw new AppError('not_found', '주문을 찾지 못했어요', 404)
    const key = `${order.id}:${input.key}`
    const known = await one(tx, 'select * from refunds where idempotency_key = $1', [key])
    if (known?.status === 'done') return { order }
    if (known?.status === 'failed') throw new AppError('refund_failed', '결제사가 거절한 환불이에요', 409)
    if (known) return { order, row: known }
    if (order.status === 'disputed' || order.status === 'lost') throw new AppError('disputed', '분쟁 중인 주문은 환불할 수 없어요', 409)
    const pending = (await one(tx, `select coalesce(sum(amount_cents),0) as s from refunds where order_id = $1 and status = 'pending'`, [order.id]))!.s
    const left = order.total_cents - order.refunded_cents - pending
    const amount = input.amount ?? left
    if (!Number.isInteger(amount) || amount <= 0 || amount > left) throw new AppError('bad_amount', '환불할 수 있는 금액을 넘었어요')
    const row = (await one(tx, `insert into refunds (order_id, amount_cents, idempotency_key, status, created_at)
      values ($1,$2,$3,'pending',$4) returning *`, [order.id, amount, key, ctx.now()]))!
    return { order, row }
  })
  return step.row ? settleRefund(ctx, step.order, step.row) : step.order
}

async function settleRefund(ctx: Context, order: Record<string, any>, row: Record<string, any>) {
  let made
  try {
    made = await ctx.provider.findRefund(order.provider_payment_id, row.id)
      ?? await ctx.provider.refund(order.provider_payment_id, row.amount_cents, row.id)
  } catch (error) {
    if (error instanceof AppError && error.code === 'provider_rejected')
      await ctx.db.query(`update refunds set status = 'failed' where id = $1 and status = 'pending'`, [row.id])
    throw error
  }
  return transaction(ctx.db, async (tx) => {
    const locked = (await one(tx, 'select * from orders where id = $1 for update', [order.id]))!
    const current = (await one(tx, 'select * from refunds where id = $1', [row.id]))!
    return current.status === 'pending' ? bookRefund(ctx, tx, locked, current, made.refundId) : locked
  })
}

/** Finishes refunds whose answer we lost. */
export async function settlePendingRefunds(ctx: Context) {
  for (const row of await rows(ctx.db, `select * from refunds where status = 'pending'
      and created_at < $1::timestamptz - interval '1 minute' order by created_at limit 50`, [ctx.now()])) {
    try {
      await settleRefund(ctx, (await one(ctx.db, 'select * from orders where id = $1', [row.order_id]))!, row)
    } catch (error) {
      console.error('refund not finished', row.id, error)
    }
  }
}

/** Books a refund that has happened. `order` must be locked by the caller. */
async function bookRefund(ctx: Context, tx: Tx, order: Record<string, any>, row: Record<string, any>, providerRefundId: string) {
  const amount = row.amount_cents
  const tax = taxPart(order, order.refunded_cents, amount)
  await tx.query(`update refunds set status = 'done', provider_refund_id = $2, tax_cents = $3 where id = $1`, [row.id, providerRefundId, tax])
  await post(tx, { sellerId: order.seller_id, orderId: order.id, memo: 'refund' }, [
    { account: 'cash', amount: -amount },
    { account: 'tax_payable', amount: tax },
    { account: 'seller', amount: amount - tax },
  ], ctx.now())
  const updated = (await one(tx, `update orders set refunded_cents = refunded_cents + $2,
      status = case when refunded_cents + $2 = total_cents then 'refunded' else 'partially_refunded' end
    where id = $1 returning *`, [order.id, amount]))!
  await enqueue(tx, order.seller_id, 'order_refunded', publicOrder(updated))
  return updated
}

const isDuplicate = (tx: Tx, paymentId: string) => one(tx, 'select 1 from duplicate_payments where provider_payment_id = $1', [paymentId])

/** A refund the provider reports. One of ours is finished; one made in its dashboard is booked here. */
export async function providerRefund(ctx: Context, tx: Tx, input: { refundId: string; paymentId: string; amount: number; reference?: string }) {
  const order = await one(tx, 'select * from orders where provider_payment_id = $1 for update', [input.paymentId])
  if (!order) {
    if (await isDuplicate(tx, input.paymentId)) return
    throw new AppError('unknown_payment', 'no order for this payment yet', 409)
  }
  if (await one(tx, `select 1 from refunds where provider_refund_id = $1
    union all select 1 from failed_refunds where provider_refund_id = $1`, [input.refundId])) return
  const ours = input.reference ? await one(tx, 'select * from refunds where id::text = $1 and order_id = $2', [input.reference, order.id]) : undefined
  if (ours) {
    if (ours.status === 'pending') await bookRefund(ctx, tx, order, ours, input.refundId)
    return
  }
  const amount = Math.min(input.amount, order.total_cents - order.refunded_cents)
  if (amount <= 0) return
  const row = (await one(tx, `insert into refunds (order_id, amount_cents, idempotency_key, status, created_at)
    values ($1,$2,$3,'pending',$4) returning *`, [order.id, amount, `provider:${input.refundId}`, ctx.now()]))!
  await bookRefund(ctx, tx, order, row, input.refundId)
}

/** The provider could not return the money after all: undo the booking. */
export async function failedRefund(ctx: Context, tx: Tx, input: { refundId: string; reference?: string }) {
  const found = await one(tx, 'select * from refunds where provider_refund_id = $1 or id::text = $2', [input.refundId, input.reference ?? ''])
  if (!found) {
    // It can arrive before the refund itself; remembered so it is never booked.
    await tx.query('insert into failed_refunds (provider_refund_id) values ($1) on conflict do nothing', [input.refundId])
    return
  }
  const order = (await one(tx, 'select * from orders where id = $1 for update', [found.order_id]))!
  const row = (await one(tx, 'select * from refunds where id = $1', [found.id]))!
  if (row.status === 'failed') return
  await tx.query(`update refunds set status = 'failed' where id = $1`, [row.id])
  if (row.status === 'pending') return
  await post(tx, { sellerId: order.seller_id, orderId: order.id, memo: 'refund failed' }, [
    { account: 'cash', amount: row.amount_cents },
    { account: 'tax_payable', amount: -row.tax_cents },
    { account: 'seller', amount: -(row.amount_cents - row.tax_cents) },
  ], ctx.now())
  await tx.query(`update orders set refunded_cents = refunded_cents - $2,
    status = case when refunded_cents - $2 = 0 then 'paid' else 'partially_refunded' end where id = $1`, [order.id, row.amount_cents])
  // The buyer is still owed this money; a person has to see it.
  await tx.query(`insert into audit_log (action, target, detail) values ('refund_failed',$1,$2)`,
    [order.id, `${input.refundId}${row.tax_reported ? ' (tax reversal already sent)' : ''}`])
}

export async function openDispute(ctx: Context, tx: Tx, input: { disputeId: string; paymentId: string; amount: number }) {
  const order = await one(tx, 'select * from orders where provider_payment_id = $1 for update', [input.paymentId])
  if (!order) {
    if (await isDuplicate(tx, input.paymentId)) return
    // Fail so the provider sends it again: the order may not be written yet.
    throw new AppError('unknown_payment', 'no order for this payment yet', 409)
  }
  // Tax already given back by refunds is not taken a second time.
  const returned = (await one(tx, `select coalesce(sum(tax_cents),0) as s from refunds where order_id = $1 and status = 'done'`, [order.id]))!.s
  const tax = Math.min(taxPart(order, 0, Math.min(input.amount, order.total_cents)), order.tax_cents - returned)
  const added = await one(tx, `insert into disputes (id, order_id, amount_cents, tax_cents) values ($1,$2,$3,$4)
    on conflict do nothing returning id`, [input.disputeId, order.id, input.amount, tax])
  if (!added) return
  await post(tx, { sellerId: order.seller_id, orderId: order.id, memo: 'dispute' }, [
    { account: 'cash', amount: -input.amount },
    { account: 'tax_payable', amount: tax },
    { account: 'seller', amount: input.amount - tax },
  ], ctx.now())
  await post(tx, { sellerId: order.seller_id, orderId: order.id, memo: 'dispute fee' }, [
    { account: 'cash', amount: -policy.disputeFeeCents },
    { account: 'seller', amount: policy.disputeFeeCents },
  ], ctx.now())
  await tx.query(`update orders set status = 'disputed' where id = $1`, [order.id])
  // Ended, not cancelled: it must not be resumed and billed to the same card.
  if (order.subscription_id) await tx.query(`update subscriptions set status = 'expired' where id = $1`, [order.subscription_id])
  await enqueue(tx, order.seller_id, 'dispute_created', publicOrder({ ...order, status: 'disputed' }))
}

export async function closeDispute(ctx: Context, tx: Tx, input: { disputeId: string; won: boolean }) {
  // Closed can arrive before opened; fail so it is sent again.
  if (!(await one(tx, 'select 1 from disputes where id = $1', [input.disputeId])))
    throw new AppError('unknown_dispute', 'dispute not booked yet', 409)
  const dispute = await one(tx, `update disputes set status = $2 where id = $1 and status = 'open' returning *`,
    [input.disputeId, input.won ? 'won' : 'lost'])
  if (!dispute) return
  const order = (await one(tx, 'select * from orders where id = $1 for update', [dispute.order_id]))!
  if (input.won) {
    await post(tx, { sellerId: order.seller_id, orderId: order.id, memo: 'dispute won' }, [
      { account: 'cash', amount: dispute.amount_cents },
      { account: 'tax_payable', amount: -dispute.tax_cents },
      { account: 'seller', amount: -(dispute.amount_cents - dispute.tax_cents) },
    ], ctx.now())
  }
  const status = !input.won ? 'lost' : order.refunded_cents === order.total_cents ? 'refunded'
    : order.refunded_cents > 0 ? 'partially_refunded' : 'paid'
  await tx.query('update orders set status = $2 where id = $1', [order.id, status])
  await enqueue(tx, order.seller_id, 'dispute_resolved', publicOrder({ ...order, status }))
}
