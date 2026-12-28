import { randomUUID } from 'node:crypto'
import { one, rows, transaction, type Db } from '../db.ts'
import { AppError } from '../util.ts'

/** A calendar month in UTC, "2027-01". */
export function month(value: string): { from: Date; to: Date } {
  const found = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value)
  if (!found) throw new AppError('bad_month', '달은 2027-01 처럼 적어 주세요')
  const [year, m] = [Number(found[1]), Number(found[2])]
  return { from: new Date(Date.UTC(year, m - 1, 1)), to: new Date(Date.UTC(year, m, 1)) }
}

/** Sales, tax taken and tax paid over in one month, by place. Refunds and disputes are netted off. */
export async function taxReport(db: Db, period: string) {
  const { from, to } = month(period)
  return rows(db, `select coalesce(o.country, l.country, '??') as country, coalesce(o.region, l.region, '') as region,
      coalesce(sum(l.amount_cents) filter (where l.account = 'cash' and l.memo not in ('dispute fee','tax paid')), 0) as gross,
      coalesce(-sum(l.amount_cents) filter (where l.account = 'tax_payable' and l.memo <> 'tax paid'), 0) as tax,
      coalesce(sum(l.amount_cents) filter (where l.account = 'tax_payable' and l.memo = 'tax paid'), 0) as paid
    from ledger_entries l left join orders o on o.id = l.order_id
    where l.created_at >= $1 and l.created_at < $2 and l.account in ('cash','tax_payable') and (o.id is not null or l.memo = 'tax paid')
    group by 1, 2 order by 1, 2`, [from, to])
}

/** Tax still owed to each place, over all time. */
export const taxOwed = (db: Db) => rows(db, `select coalesce(o.country, l.country, '??') as country,
    coalesce(o.region, l.region, '') as region, -sum(l.amount_cents) as owed
  from ledger_entries l left join orders o on o.id = l.order_id where l.account = 'tax_payable'
  group by 1, 2 having sum(l.amount_cents) <> 0 order by 1, 2`)

/** Records tax already sent to an authority. It does not send money. */
export async function recordTaxPayment(db: Db, input: { country: string; region?: string; period: string; amountCents: number; reference: string }, actor: string, now: Date) {
  const country = input.country.trim().toUpperCase()
  const region = input.region?.trim().toUpperCase() ?? ''
  const reference = input.reference.trim()
  if (!/^[A-Z]{2}$/.test(country)) throw new AppError('bad_country', '나라 코드는 두 글자예요')
  month(input.period)
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new AppError('bad_amount', '금액을 확인해 주세요')
  if (!reference) throw new AppError('missing', '납부 번호를 적어 주세요')
  await transaction(db, async (tx) => {
    const made = await one(tx, `insert into tax_payments (country, region, period, amount_cents, reference, actor, created_at)
      values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id`, [country, region, input.period, input.amountCents, reference, actor, now])
    if (!made) throw new AppError('exists', '같은 납부 번호가 이미 있어요', 409)
    const txn = randomUUID()
    for (const [account, amount] of [['tax_payable', input.amountCents], ['cash', -input.amountCents]] as const)
      await tx.query(`insert into ledger_entries (txn, account, amount_cents, memo, country, region, created_at, available_at)
        values ($1,$2,$3,'tax paid',$4,$5,$6,$6)`, [txn, account, amount, country, region, now])
    await tx.query(`insert into audit_log (actor, action, target, detail) values ($1,'tax_paid',$2,$3)`, [actor, `${country} ${region} ${input.period}`, reference])
  })
}

export const JOURNAL_LIMIT = 100_000

/** Every ledger line of a month, for the accountant. */
export async function journal(db: Db, period: string) {
  const { from, to } = month(period)
  const found = await rows(db, `select l.created_at, l.txn, l.account, l.amount_cents, l.seller_id, l.order_id,
      coalesce(o.country, l.country, '') as country, coalesce(o.region, l.region, '') as region, l.memo
    from ledger_entries l left join orders o on o.id = l.order_id
    where l.created_at >= $1 and l.created_at < $2 order by l.id limit $3`, [from, to, JOURNAL_LIMIT + 1])
  // A cut-off file must never pass as the whole month.
  if (found.length > JOURNAL_LIMIT) throw new AppError('too_large', '이 달은 파일 하나로 내보내기에 너무 커요', 413)
  return found
}

const cents = (n: number) => (n / 100).toFixed(2)

/** Spreadsheet-safe CSV: text that could be read as a formula is quoted off. */
export function csv(header: string[], lines: (string | number)[][]): string {
  const cell = (v: string | number) => {
    let text = String(v)
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  return `\uFEFF${[header, ...lines].map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`
}

export const taxCsv = (period: string, found: Record<string, any>[]) => csv(
  ['month', 'country', 'region', 'gross_usd', 'net_sales_usd', 'tax_usd', 'tax_paid_usd'],
  found.map((r) => [period, r.country, r.region, cents(r.gross), cents(r.gross - r.tax), cents(r.tax), cents(r.paid)]))

export const journalCsv = (found: Record<string, any>[]) => csv(
  ['date_utc', 'transaction', 'account', 'debit_usd', 'credit_usd', 'seller', 'order', 'country', 'region', 'memo'],
  found.map((r) => [r.created_at.toISOString(), r.txn, r.account, r.amount_cents > 0 ? cents(r.amount_cents) : '',
    r.amount_cents < 0 ? cents(-r.amount_cents) : '', r.seller_id ?? '', r.order_id ?? '', r.country, r.region, r.memo]))
