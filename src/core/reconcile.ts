import { rows } from '../db.ts'
import type { Context } from './sales.ts'

/** Compares recent orders with the provider's own record, and the ledger with itself. */
export async function reconcile(ctx: Context, days = 30) {
  const issues: string[] = []
  const since = new Date(ctx.now().getTime() - days * 86_400_000)
  for (const o of await rows(ctx.db, 'select id, provider_payment_id, total_cents from orders where created_at >= $1 order by created_at desc limit 500', [since])) {
    try {
      const p = await ctx.provider.getPayment(o.provider_payment_id)
      if (p.status !== 'succeeded' || p.amountCents !== o.total_cents) issues.push(`주문 ${o.id}: 결제사 상태 ${p.status}, 금액 ${p.amountCents}`)
    } catch {
      issues.push(`주문 ${o.id}: 결제사에서 찾지 못했어요`)
    }
  }
  for (const t of await rows(ctx.db, 'select txn from ledger_entries group by txn having sum(amount_cents) <> 0 limit 20'))
    issues.push(`원장 ${t.txn}: 차변과 대변이 달라요`)
  return issues
}
