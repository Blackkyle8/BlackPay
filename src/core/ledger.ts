import { randomUUID } from 'node:crypto'
import { one, type Tx } from '../db.ts'

export type Account = 'cash' | 'tax_payable' | 'fee_revenue' | 'seller' | 'reserve' | 'payout_clearing'
export interface Line { account: Account; amount: number; availableAt?: Date }

/** Writes one balanced transaction. Must run inside a database transaction. */
export async function post(tx: Tx, ref: { sellerId: string; orderId?: string; payoutId?: string; memo: string }, lines: Line[], now = new Date()) {
  const txn = randomUUID()
  for (const line of lines) {
    if (line.amount === 0) continue
    await tx.query(
      `insert into ledger_entries (txn, account, seller_id, amount_cents, available_at, order_id, payout_id, memo, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [txn, line.account, ref.sellerId, line.amount, line.availableAt ?? now, ref.orderId ?? null, ref.payoutId ?? null, ref.memo, now],
    )
  }
}

/** What we owe the seller, split by when it can be paid. Credits are negative in the ledger. */
export async function balance(db: Tx, sellerId: string, now = new Date()) {
  const r = await one(db, `select
      coalesce(-sum(amount_cents) filter (where available_at <= $2), 0) as available,
      coalesce(-sum(amount_cents) filter (where available_at > $2 and account = 'seller'), 0) as held,
      coalesce(-sum(amount_cents) filter (where available_at > $2 and account = 'reserve'), 0) as reserve
    from ledger_entries where seller_id = $1 and account in ('seller','reserve')`, [sellerId, now])
  return { available: r!.available as number, held: r!.held as number, reserve: r!.reserve as number }
}
