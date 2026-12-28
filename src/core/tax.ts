import { rows } from '../db.ts'
import type { Context } from './sales.ts'

/** Sends sales and refunds to the provider's tax records. Retried until it works. */
export async function reportTax(ctx: Context) {
  for (const o of await rows(ctx.db, `select id, tax_calculation, provider_payment_id from orders
      where tax_transaction is null and tax_calculation is not null order by created_at limit 50`)) {
    try {
      const { taxTransaction } = await ctx.provider.recordTax(o.tax_calculation, o.provider_payment_id)
      await ctx.db.query('update orders set tax_transaction = $2 where id = $1', [o.id, taxTransaction])
    } catch (error) {
      console.error('tax record failed', o.id, error)
    }
  }
  for (const r of await rows(ctx.db, `select r.id, r.tax_cents, r.amount_cents, o.tax_transaction from refunds r join orders o on o.id = r.order_id
      where not r.tax_reported and r.status = 'done' and o.tax_transaction is not null order by r.created_at limit 50`)) {
    try {
      await ctx.provider.reverseTax(r.tax_transaction, r.tax_cents, r.amount_cents, r.id)
      await ctx.db.query('update refunds set tax_reported = true where id = $1', [r.id])
    } catch (error) {
      console.error('tax reversal failed', r.id, error)
    }
  }
  for (const d of await rows(ctx.db, `select d.id, d.tax_cents, least(d.amount_cents, o.total_cents - o.refunded_cents) as amount, o.tax_transaction
      from disputes d join orders o on o.id = d.order_id
      where d.status = 'lost' and not d.tax_reported and o.tax_transaction is not null limit 50`)) {
    try {
      if (d.amount > 0) await ctx.provider.reverseTax(d.tax_transaction, d.tax_cents, Number(d.amount), d.id)
      await ctx.db.query('update disputes set tax_reported = true where id = $1', [d.id])
    } catch (error) {
      console.error('tax reversal failed', d.id, error)
    }
  }
}
