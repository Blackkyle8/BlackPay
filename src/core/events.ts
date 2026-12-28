import { one, transaction } from '../db.ts'
import type { ProviderEvent } from '../providers/types.ts'
import { closeDispute, failedRefund, openDispute, providerRefund } from './refunds.ts'
import { completePayment, type Context } from './sales.ts'

/** A provider webhook, after its signature was checked. Repeats do nothing. */
export async function handleProviderEvent(ctx: Context, event: ProviderEvent) {
  if (event.type === 'ignored') return
  // completePayment is idempotent by itself, so it runs before the event is marked seen.
  if (event.type === 'payment.succeeded') await completePayment(ctx, event.paymentId)
  await transaction(ctx.db, async (tx) => {
    const fresh = await one(tx, 'insert into provider_events (id, type) values ($1,$2) on conflict do nothing returning id', [event.id, event.type])
    if (!fresh) return
    if (event.type === 'refund.created') await providerRefund(ctx, tx, { refundId: event.refundId, paymentId: event.paymentId, amount: event.amountCents, reference: event.reference })
    if (event.type === 'refund.failed') await failedRefund(ctx, tx, { refundId: event.refundId, reference: event.reference })
    if (event.type === 'dispute.opened') await openDispute(ctx, tx, { disputeId: event.disputeId, paymentId: event.paymentId, amount: event.amountCents })
    if (event.type === 'dispute.closed') await closeDispute(ctx, tx, { disputeId: event.disputeId, won: event.won })
  })
}
