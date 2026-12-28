import { one, transaction, type Tx } from '../db.ts'
import policy from '../../config/policy.json' with { type: 'json' }
import { AppError } from '../util.ts'
import { post } from './ledger.ts'
import { publicOrder, type Context } from './sales.ts'
import { enqueue } from './webhooks.ts'

/** The tax part of `amount`, rounded so that refunding everything returns exactly the tax taken. */
const taxPart = (order: Record<string, any>, from: number, amount: number) =>
  Math.round((order.tax_cents * (from + amount)) / order.total_cents) - Math.round((order.tax_cents * from) / order.total_cents)

/** Our fee is not returned on a refund; the seller bears the whole amount less tax. */
export async function refund(ctx: Context, orderId: string, input: { amount?: number; key: string; sellerId?: string }) {
  return transaction(ctx.db, async (tx) => {
    const order = await one(tx, `select * from orders where id::text = $1 and ($2::uuid is null or seller_id = $2) for update`,
      [orderId, input.sellerId ?? null])
    if (!order) throw new AppError('not_found', '주문을 찾지 못했어요', 404)
    const key = `${order.id}:${input.key}`
    if (await one(tx, 'select 1 from refunds where idempotency_key = $1', [key])) return order
    if (order.status === 'disputed' || order.status === 'lost') throw new AppError('disputed', '분쟁 중인 주문은 환불할 수 없어요', 409)
    const left = order.total_cents - order.refunded_cents
    const amount = input.amount ?? left
    if (!Number.isInteger(amount) || amount <= 0 || amount > left) throw new AppError('bad_amount', '환불할 수 있는 금액을 넘었어요')
    const { refundId } = await ctx.provider.refund(order.provider_payment_id, amount, key)
    await tx.query('insert into refunds (order_id, amount_cents, provider_refund_id, idempotency_key) values ($1,$2,$3,$4)',
      [order.id, amount, refundId, key])
    const tax = taxPart(order, order.refunded_cents, amount)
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
  })
}

export async function openDispute(ctx: Context, tx: Tx, input: { disputeId: string; paymentId: string; amount: number }) {
  const order = await one(tx, 'select * from orders where provider_payment_id = $1 for update', [input.paymentId])
  // Fail so the provider sends it again: the order may not be written yet.
  if (!order) throw new AppError('unknown_payment', 'no order for this payment yet', 409)
  const added = await one(tx, `insert into disputes (id, order_id, amount_cents) values ($1,$2,$3)
    on conflict do nothing returning id`, [input.disputeId, order.id, input.amount])
  if (!added) return
  const tax = taxPart(order, 0, Math.min(input.amount, order.total_cents))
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
  if (order.subscription_id)
    await tx.query(`update subscriptions set status = 'cancelled' where id = $1 and status <> 'expired'`, [order.subscription_id])
  await enqueue(tx, order.seller_id, 'dispute_created', publicOrder({ ...order, status: 'disputed' }))
}

export async function closeDispute(ctx: Context, tx: Tx, input: { disputeId: string; won: boolean }) {
  const dispute = await one(tx, `update disputes set status = $2 where id = $1 and status = 'open' returning *`,
    [input.disputeId, input.won ? 'won' : 'lost'])
  if (!dispute) return
  const order = (await one(tx, 'select * from orders where id = $1 for update', [dispute.order_id]))!
  if (input.won) {
    const tax = taxPart(order, 0, Math.min(dispute.amount_cents, order.total_cents))
    await post(tx, { sellerId: order.seller_id, orderId: order.id, memo: 'dispute won' }, [
      { account: 'cash', amount: dispute.amount_cents },
      { account: 'tax_payable', amount: -tax },
      { account: 'seller', amount: -(dispute.amount_cents - tax) },
    ], ctx.now())
  }
  const status = input.won ? (order.refunded_cents > 0 ? 'partially_refunded' : 'paid') : 'lost'
  await tx.query('update orders set status = $2 where id = $1', [order.id, status])
  await enqueue(tx, order.seller_id, 'dispute_resolved', publicOrder({ ...order, status }))
}
