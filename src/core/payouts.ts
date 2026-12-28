import policy from '../../config/policy.json' with { type: 'json' }
import { one, rows, transaction } from '../db.ts'
import { AppError } from '../util.ts'
import { balance, post } from './ledger.ts'
import type { Context } from './sales.ts'

/** Prepares payouts. A person sends the money and then marks each one paid. */
export async function buildPayouts(ctx: Context) {
  const made: Record<string, any>[] = []
  // No account, or one changed in the last three days, waits.
  for (const seller of await rows(ctx.db, `select id from sellers where status = 'approved' and payout_account is not null
      and payout_account_changed_at <= $1::timestamptz - interval '3 days'`, [ctx.now()])) {
    await transaction(ctx.db, async (tx) => {
      await tx.query('select 1 from sellers where id = $1 for update', [seller.id])
      if (await one(tx, `select 1 from payouts where seller_id = $1 and status = 'pending'`, [seller.id])) return
      const { available } = await balance(tx, seller.id, ctx.now())
      if (available < policy.payout.minimumCents) return
      // The account is copied: what an admin pays is what was on file when the payout was made.
      const payout = (await one(tx, `insert into payouts (seller_id, amount_cents, account)
        select id, $2, payout_account from sellers where id = $1 returning *`, [seller.id, available]))!
      await post(tx, { sellerId: seller.id, payoutId: payout.id, memo: 'payout prepared' }, [
        { account: 'seller', amount: available },
        { account: 'payout_clearing', amount: -available },
      ], ctx.now())
      made.push(payout)
    })
  }
  return made
}

export async function decidePayout(ctx: Context, payoutId: string, paid: boolean, reference: string, actor: string) {
  return transaction(ctx.db, async (tx) => {
    const p = await one(tx, `update payouts set status = $2, reference = $3, decided_at = $4
      where id::text = $1 and status = 'pending' returning *`, [payoutId, paid ? 'paid' : 'failed', reference, ctx.now()])
    if (!p) throw new AppError('not_found', '대기 중인 정산을 찾지 못했어요', 404)
    await post(tx, { sellerId: p.seller_id, payoutId: p.id, memo: paid ? 'payout sent' : 'payout failed' }, [
      { account: 'payout_clearing', amount: p.amount_cents },
      { account: paid ? 'cash' : 'seller', amount: -p.amount_cents },
    ], ctx.now())
    await tx.query('insert into audit_log (actor, action, target, detail) values ($1,$2,$3,$4)',
      [actor, paid ? 'payout_paid' : 'payout_failed', p.id, reference])
    return p
  })
}
