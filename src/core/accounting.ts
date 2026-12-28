import { randomUUID } from 'node:crypto'
import { one, rows, transaction, type Db, type Tx } from '../db.ts'
import { AppError } from '../util.ts'

/** A calendar month in UTC, "2027-01". */
export function month(value: string): { from: Date; to: Date } {
  const found = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value)
  if (!found) throw new AppError('bad_month', '달은 2027-01 처럼 적어 주세요')
  const [year, m] = [Number(found[1]), Number(found[2])]
  return { from: new Date(Date.UTC(year, m - 1, 1)), to: new Date(Date.UTC(year, m, 1)) }
}

/**
 * Sales and tax taken in one month, by place, refunds and disputes netted off.
 * `paid` is what was paid over for that month, whenever it was sent.
 */
export async function taxReport(db: Db, period: string) {
  const { from, to } = month(period)
  return rows(db, `select country, region, coalesce(sum(gross),0) as gross, coalesce(sum(tax),0) as tax, coalesce(sum(paid),0) as paid from (
      select coalesce(o.country, '??') as country, coalesce(o.region, '') as region,
        case when l.account = 'cash' and l.memo <> 'dispute fee' then l.amount_cents else 0 end as gross,
        case when l.account = 'tax_payable' then -l.amount_cents else 0 end as tax, 0 as paid
      from ledger_entries l join orders o on o.id = l.order_id
      where l.created_at >= $1 and l.created_at < $2 and l.account in ('cash','tax_payable')
      union all
      select country, region, 0, 0, amount_cents from tax_payments where period = $3 and cancelled_at is null
    ) x group by 1, 2 order by 1, 2`, [from, to, period])
}

/** Tax still owed to each place, over all time. */
export const taxOwed = (db: Tx) => rows(db, `select coalesce(o.country, l.country, '??') as country,
    coalesce(o.region, l.region, '') as region, -sum(l.amount_cents) as owed
  from ledger_entries l left join orders o on o.id = l.order_id where l.account = 'tax_payable'
  group by 1, 2 having sum(l.amount_cents) <> 0 order by 1, 2`)

type Place = { country: string; region: string }

async function taxLines(tx: Tx, place: Place, amount: number, memo: string, now: Date) {
  const txn = randomUUID()
  for (const [account, value] of [['tax_payable', amount], ['cash', -amount]] as const)
    await tx.query(`insert into ledger_entries (txn, account, amount_cents, memo, country, region, created_at, available_at)
      values ($1,$2,$3,$4,$5,$6,$7,$7)`, [txn, account, value, memo, place.country, place.region, now])
}

/** Records tax already sent to an authority. It does not send money. */
export async function recordTaxPayment(db: Db, input: { country: string; region?: string; period: string; amountCents: number; reference: string; more?: boolean }, actor: string, now: Date) {
  const country = input.country.trim().toUpperCase()
  const region = input.region?.trim().toUpperCase() ?? ''
  const reference = input.reference.trim()
  if (!/^[A-Z]{2}$/.test(country)) throw new AppError('bad_country', '나라 코드는 두 글자예요')
  month(input.period)
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new AppError('bad_amount', '금액을 확인해 주세요')
  if (!reference) throw new AppError('missing', '납부 번호를 적어 주세요')
  await transaction(db, async (tx) => {
    const owed = (await taxOwed(tx)).find((r) => r.country === country && r.region === region)?.owed ?? 0
    if (input.amountCents > owed && !input.more)
      throw new AppError('over_owed', '남은 세금보다 큰 금액이에요. 맞다면 확인 칸을 표시해 주세요', 409)
    const made = await one(tx, `insert into tax_payments (country, region, period, amount_cents, reference, actor, created_at)
      values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id`, [country, region, input.period, input.amountCents, reference, actor, now])
    if (!made) throw new AppError('exists', '같은 납부 번호가 이미 있어요', 409)
    await taxLines(tx, { country, region }, input.amountCents, 'tax paid', now)
    await tx.query(`insert into audit_log (actor, action, target, detail) values ($1,'tax_paid',$2,$3)`, [actor, `${country} ${region} ${input.period}`, reference])
  })
}

/** Undoes a payment entered by mistake with an opposite entry; nothing is erased. */
export async function cancelTaxPayment(db: Db, id: string, actor: string, now: Date) {
  await transaction(db, async (tx) => {
    const p = await one(tx, 'update tax_payments set cancelled_at = $2 where id::text = $1 and cancelled_at is null returning *', [id, now])
    if (!p) throw new AppError('not_found', '취소할 납부 기록을 찾지 못했어요', 404)
    await taxLines(tx, { country: p.country, region: p.region }, -Number(p.amount_cents), 'tax payment cancelled', now)
    await tx.query(`insert into audit_log (actor, action, target, detail) values ($1,'tax_payment_cancelled',$2,$3)`, [actor, p.id, p.reference])
  })
}

export const taxPayments = (db: Db) => rows(db, 'select * from tax_payments where cancelled_at is null order by created_at desc limit 50')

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
