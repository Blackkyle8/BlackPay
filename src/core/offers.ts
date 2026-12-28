import { one, rows, transaction, type Db, type Tx } from '../db.ts'
import { AppError, dollars, secret } from '../util.ts'
import { queueMail } from './mail.ts'

const CODE = /^[A-Z0-9_-]{3,30}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Never below the smallest price we sell at. */
const MIN_CHARGE = 100

export const discountOff = (price: number, d: { percent: number | null; amount_cents: number | null } | undefined) =>
  !d ? 0 : Math.max(0, Math.min(d.percent ? Math.round((price * d.percent) / 100) : d.amount_cents!, price - MIN_CHARGE))

export async function createDiscount(db: Db, sellerId: string, input: { code: string; percent?: number; amountCents?: number; forever?: boolean; maxUses?: number; expires?: string }) {
  const code = input.code.trim().toUpperCase()
  if (!CODE.test(code)) throw new AppError('bad_code', '코드는 영문, 숫자 3~30자로 해 주세요')
  const percent = input.percent || null
  const amount = input.amountCents || null
  if (!percent === !amount) throw new AppError('bad_discount', '비율이나 금액 중 하나만 적어 주세요')
  if (percent && !(Number.isInteger(percent) && percent >= 1 && percent <= 90)) throw new AppError('bad_discount', '비율은 1~90%로 해 주세요')
  if (amount && !(Number.isInteger(amount) && amount >= 1 && amount <= 99_999_900)) throw new AppError('bad_discount', '할인 금액을 확인해 주세요')
  const maxUses = input.maxUses || null
  if (maxUses && !(Number.isInteger(maxUses) && maxUses > 0)) throw new AppError('bad_discount', '사용 횟수를 확인해 주세요')
  const expires = input.expires ? new Date(`${input.expires}T23:59:59Z`) : null
  if (expires && Number.isNaN(expires.getTime())) throw new AppError('bad_discount', '만료일을 확인해 주세요')
  const made = await one(db, `insert into discounts (seller_id, code, percent, amount_cents, forever, max_uses, expires_at)
    values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id`, [sellerId, code, percent, amount, !!input.forever, maxUses, expires])
  if (!made) throw new AppError('exists', '이미 있는 코드예요', 409)
}

/** A code usable right now. Uses in payments still open are counted too. */
export async function usableDiscount(tx: Tx, sellerId: string, code: string, checkoutId: string, now: Date) {
  const d = await one(tx, `select * from discounts where seller_id = $1 and code = $2 and active for update`, [sellerId, code.trim().toUpperCase()])
  if (!d || (d.expires_at && d.expires_at < now)) throw new AppError('bad_code', '쓸 수 없는 할인 코드예요')
  if (d.max_uses) {
    const open = (await one(tx, `select count(*) as n from checkouts where discount_id = $1 and (status = 'processing' or (status = 'open' and setup_id is not null)) and id <> $2
      and payment_started_at > $3::timestamptz - interval '1 hour'`, [d.id, checkoutId, now]))!.n
    if (d.uses + open >= d.max_uses) throw new AppError('used_up', '할인 코드를 다 썼어요')
  }
  return d
}

export async function createAffiliate(db: Db, sellerId: string, input: { name: string; email: string; percent: number }) {
  if (!input.name.trim() || !EMAIL.test(input.email.trim())) throw new AppError('missing', '이름과 메일을 확인해 주세요')
  if (!Number.isInteger(input.percent) || input.percent < 1 || input.percent > 80) throw new AppError('bad_percent', '수수료는 1~80%로 해 주세요')
  const code = secret('r').slice(2, 12).replace(/[^A-Za-z0-9]/g, 'x').toUpperCase()
  await db.query('insert into affiliates (seller_id, name, email, code, percent) values ($1,$2,$3,$4,$5)',
    [sellerId, input.name.trim(), input.email.trim().toLowerCase(), code, input.percent])
  return code
}

export const affiliateFor = (db: Tx, sellerId: string, code: string | undefined) => code
  ? one(db, 'select id from affiliates where seller_id = $1 and code = $2 and active', [sellerId, code.trim().toUpperCase()])
  : Promise.resolve(undefined)

/** What each affiliate has earned, less the share of anything refunded or disputed. The seller pays them. */
export const affiliateReport = (db: Db, sellerId: string) => rows(db, `select a.id, a.name, a.email, a.code, a.percent, a.paid_cents, a.active,
    count(o.id) as sales,
    coalesce(sum(case when o.status in ('disputed','lost') then 0
      else round(o.affiliate_cents::numeric * (o.total_cents - o.refunded_cents) / o.total_cents) end), 0)::bigint as earned_cents
  from affiliates a left join orders o on o.affiliate_id = a.id where a.seller_id = $1
  group by a.id order by a.created_at desc limit 200`, [sellerId])

export async function payAffiliate(db: Db, sellerId: string, id: string, cents: number) {
  if (!Number.isInteger(cents) || cents <= 0) throw new AppError('bad_amount', '지급한 금액을 확인해 주세요')
  const done = await one(db, 'update affiliates set paid_cents = paid_cents + $3 where id::text = $1 and seller_id = $2 returning id', [id, sellerId, cents])
  if (!done) throw new AppError('not_found', '제휴 파트너를 찾지 못했어요', 404)
}

export const MAX_FILE = 10 * 1024 * 1024
const MAX_FILES = 5
const MAX_STORED = 100 * 1024 * 1024

export async function addFile(db: Db, sellerId: string, productId: string, file: { name: string; bytes: Buffer }) {
  const name = file.name.replace(/[\x00-\x1f\x7f"\\/]/g, '_').slice(-120)
  if (!name || !file.bytes.length) throw new AppError('missing', '파일을 골라 주세요')
  if (file.bytes.length > MAX_FILE) throw new AppError('too_large', '파일은 10MB까지 올릴 수 있어요', 413)
  await transaction(db, async (tx) => {
    await tx.query('select 1 from sellers where id = $1 for update', [sellerId])
    if (!(await one(tx, 'select 1 from products where id::text = $1 and seller_id = $2', [productId, sellerId])))
      throw new AppError('not_found', '상품을 찾지 못했어요', 404)
    const used = (await one(tx, `select coalesce(sum(f.size),0) as bytes, count(*) filter (where f.product_id::text = $2) as here
      from product_files f join products p on p.id = f.product_id where p.seller_id = $1`, [sellerId, productId]))!
    if (used.here >= MAX_FILES) throw new AppError('too_many', '상품 하나에 파일은 5개까지예요')
    if (used.bytes + file.bytes.length > MAX_STORED) throw new AppError('too_large', '저장 공간 100MB를 다 썼어요', 413)
    await tx.query('insert into product_files (product_id, name, size, data) values ($1,$2,$3,$4)', [productId, name, file.bytes.length, file.bytes])
  })
}

export const filesForPrice = (db: Db, priceId: string) => rows(db, `select f.id, f.name, f.size from product_files f
  join prices p on p.product_id = f.product_id where p.id = $1 order by f.created_at limit 10`, [priceId])

/** The file, only if it belongs to the product this price sells. */
export const fileForPrice = (db: Db, priceId: string, fileId: string) => one(db, `select f.name, f.data from product_files f
  join prices p on p.product_id = f.product_id where p.id = $1 and f.id::text = $2`, [priceId, fileId])

export async function saveStore(db: Db, sellerId: string, input: { slug: string; intro: string; on: boolean }) {
  const slug = input.slug.trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{2,29}$/.test(slug)) throw new AppError('bad_slug', '주소는 영문 소문자, 숫자, - 3~30자로 해 주세요')
  if (await one(db, 'select 1 from sellers where slug = $1 and id <> $2', [slug, sellerId])) throw new AppError('taken', '이미 쓰는 주소예요', 409)
  await db.query('update sellers set slug = $2, store_intro = $3, store_on = $4 where id = $1', [sellerId, slug, input.intro.trim().slice(0, 500), input.on])
}

export const storeBySlug = (db: Db, slug: string) =>
  one(db, `select id, name, slug, store_intro, website from sellers where slug = $1 and store_on and status = 'approved'`, [slug])

/** A tick at checkout is not proof of the address: news starts only after the link in this mail. */
export async function askForNews(ctx: { publicUrl?: string }, tx: Tx, customerId: string) {
  const c = (await one(tx, `select k.email, k.unsubscribe_token, k.marketing_consent_at, s.name from customers k
    join sellers s on s.id = k.seller_id where k.id = $1`, [customerId]))!
  if (c.marketing_consent_at) return
  const token = c.unsubscribe_token ?? secret('un')
  await tx.query('update customers set unsubscribe_token = $2 where id = $1', [customerId, token])
  await queueMail(tx, c.email, `[BlackPay] ${c.name} 소식 메일 받기 확인`,
    `소식 메일을 받으려면 아래 링크에서 확인해 주세요. 확인하지 않으면 보내지 않아요.\n${ctx.publicUrl ?? ''}/subscribe/${token}\n`)
}

export const subscribe = (db: Db, token: string, now: Date) =>
  one(db, 'update customers set marketing_consent_at = $2 where unsubscribe_token = $1 returning id', [token, now])

const MAX_RECIPIENTS = 500

export const consented = async (db: Tx, sellerId: string) =>
  (await one(db, 'select count(*) as n from customers where seller_id = $1 and marketing_consent_at is not null', [sellerId]))!.n as number

/** News to buyers who asked for it. Marked as an ad, with a way out in every mail. */
export async function broadcast(db: Db, sellerId: string, input: { subject: string; body: string }, publicUrl: string, now: Date) {
  const subject = input.subject.replace(/\s+/g, ' ').trim()
  const body = input.body.trim()
  if (!subject || !body || subject.length > 150 || body.length > 5000) throw new AppError('missing', '제목(150자)과 내용(5000자)을 적어 주세요')
  return transaction(db, async (tx) => {
    const seller = (await one(tx, 'select s.name, u.email from sellers s join users u on u.id = s.owner_id where s.id = $1 for update of s', [sellerId]))!
    if (await one(tx, `select 1 from broadcasts where seller_id = $1 and created_at > $2::timestamptz - interval '1 day'`, [sellerId, now]))
      throw new AppError('too_many', '소식 메일은 하루에 한 번 보낼 수 있어요', 429)
    const people = await rows(tx, `select id, email, unsubscribe_token from customers
      where seller_id = $1 and marketing_consent_at is not null order by marketing_consent_at limit $2`, [sellerId, MAX_RECIPIENTS])
    if (!people.length) throw new AppError('nobody', '받겠다고 한 구매자가 아직 없어요')
    for (const p of people) {
      let token = p.unsubscribe_token
      if (!token) await tx.query('update customers set unsubscribe_token = $2 where id = $1', [p.id, (token = secret('un'))])
      await queueMail(tx, p.email, `(광고) [${seller.name}] ${subject}`,
        `${body}\n\n---\n보낸 곳: ${seller.name} (${seller.email}), BlackPay로 발송\n수신 거부: ${publicUrl}/unsubscribe/${token}\n`)
    }
    await tx.query('insert into broadcasts (seller_id, subject, body, recipients, created_at) values ($1,$2,$3,$4,$5)',
      [sellerId, subject, body, people.length, now])
    return people.length
  })
}

export const unsubscribe = (db: Db, token: string) =>
  one(db, 'update customers set marketing_consent_at = null where unsubscribe_token = $1 returning id', [token])

export const priceLabel = (p: Record<string, any>) =>
  `${dollars(p.amount_cents)}${p.interval === 'month' ? ' / 월' : p.interval === 'year' ? ' / 년' : ''}${p.trial_days ? ` · ${p.trial_days}일 무료 체험` : ''}`
