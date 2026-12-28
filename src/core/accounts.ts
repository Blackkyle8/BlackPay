import { one, rows, transaction, type Db } from '../db.ts'
import { AppError, checkPassword, hashPassword, secret, sha256 } from '../util.ts'
import { queueMail } from './mail.ts'
import { assertPublicUrl } from './webhooks.ts'

const SESSION_DAYS = 14

export async function signUp(db: Db, email: string, password: string) {
  const address = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new AppError('bad_email', '메일 주소를 확인해 주세요')
  if (password.length < 10) throw new AppError('weak_password', '비밀번호는 10자 이상으로 해 주세요')
  const user = await one(db, `insert into users (email, password_hash) values ($1,$2) on conflict do nothing returning id`,
    [address, hashPassword(password)])
  if (!user) throw new AppError('taken', '이미 가입한 메일이에요. 로그인해 주세요', 409)
  return user.id as string
}

export async function signIn(db: Db, email: string, password: string) {
  const user = await one(db, 'select * from users where email = $1', [email.trim().toLowerCase()])
  if (!user || !checkPassword(password, user.password_hash)) throw new AppError('bad_login', '메일이나 비밀번호가 맞지 않아요', 401)
  return user.id as string
}

export async function openSession(db: Db, userId: string) {
  const token = secret('sess')
  await db.query(`insert into sessions (token_hash, user_id, csrf, expires_at) values ($1,$2,$3, now() + make_interval(days => $4))`,
    [sha256(token), userId, secret('csrf'), SESSION_DAYS])
  return token
}

export async function session(db: Db, token: string) {
  return one(db, `select u.id as user_id, u.email, u.is_admin, u.totp_enabled, u.email_verified, s.csrf, s.totp_pending, x.id as seller_id, x.status as seller_status,
      x.name as seller_name, x.status_reason
    from sessions s join users u on u.id = s.user_id left join sellers x on x.owner_id = u.id
    where s.token_hash = $1 and s.expires_at > now()`, [sha256(token)])
}

export async function applySeller(db: Db, userId: string, input: { name: string; website: string; description: string }) {
  if (!input.name.trim() || !input.description.trim()) throw new AppError('missing', '상호와 판매할 상품 설명을 적어 주세요')
  if (!/^https:\/\//.test(input.website)) throw new AppError('bad_url', '웹사이트는 https 주소로 적어 주세요')
  const made = await one(db, `insert into sellers (owner_id, name, website, description) values ($1,$2,$3,$4)
    on conflict (owner_id) do update set name = excluded.name, website = excluded.website, description = excluded.description,
      status = 'pending', status_reason = null where sellers.status = 'rejected'
    returning id`, [userId, input.name.trim(), input.website.trim(), input.description.trim()])
  if (!made) throw new AppError('exists', '이미 심사를 요청했어요', 409)
  return made.id as string
}

export async function reviewSeller(db: Db, sellerId: string, status: 'approved' | 'rejected' | 'suspended', reason: string, actor: string) {
  await transaction(db, async (tx) => {
    const s = await one(tx, `update sellers set status = $2, status_reason = $3,
        approved_at = case when $2 = 'approved' then coalesce(approved_at, now()) else approved_at end
      where id::text = $1 returning id`, [sellerId, status, reason || null])
    if (!s) throw new AppError('not_found', '판매자를 찾지 못했어요', 404)
    await tx.query('insert into audit_log (actor, action, target, detail) values ($1,$2,$3,$4)', [actor, `seller_${status}`, sellerId, reason])
  })
}

function checkPrice(input: { amountCents: number; interval?: string | null; trialDays?: number }) {
  const interval = input.interval || null
  const trialDays = input.trialDays || 0
  if (!Number.isInteger(input.amountCents) || input.amountCents < 100 || input.amountCents > 99_999_900)
    throw new AppError('bad_amount', '가격은 $1.00 이상으로 적어 주세요')
  if (interval !== null && interval !== 'month' && interval !== 'year') throw new AppError('bad_interval', '결제 주기를 골라 주세요')
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90) throw new AppError('bad_trial', '무료 체험은 90일까지예요')
  if (trialDays && !interval) throw new AppError('bad_trial', '무료 체험은 구독 상품에만 둘 수 있어요')
  return { interval, trialDays }
}

export async function addPrice(db: Db, sellerId: string, productId: string, input: { amountCents: number; interval?: string | null; trialDays?: number }) {
  const { interval, trialDays } = checkPrice(input)
  const made = await one(db, `insert into prices (product_id, amount_cents, interval, trial_days)
    select id, $3, $4, $5 from products where id::text = $1 and seller_id = $2
      and (select count(*) from prices where product_id = products.id and active) < 6 returning id`,
    [productId, sellerId, input.amountCents, interval, trialDays])
  if (!made) throw new AppError('not_found', '가격을 더할 수 없어요. 상품 하나에 6개까지예요', 404)
  return made.id as string
}

export async function createProduct(db: Db, sellerId: string, input: { name: string; description?: string; amountCents: number; interval?: string | null; trialDays?: number }) {
  if (!input.name.trim()) throw new AppError('missing', '상품 이름을 적어 주세요')
  const { interval, trialDays } = checkPrice(input)
  return transaction(db, async (tx) => {
    const product = (await one(tx, 'insert into products (seller_id, name, description) values ($1,$2,$3) returning id',
      [sellerId, input.name.trim(), input.description ?? '']))!
    const price = (await one(tx, 'insert into prices (product_id, amount_cents, interval, trial_days) values ($1,$2,$3,$4) returning id',
      [product.id, input.amountCents, interval, trialDays]))!
    return { productId: product.id as string, priceId: price.id as string }
  })
}

export const listProducts = (db: Db, sellerId: string) => rows(db, `select pr.id, pr.name, pr.active, p.id as price_id,
    p.amount_cents, p.interval, p.trial_days from products pr join prices p on p.product_id = pr.id and p.active
  where pr.seller_id = $1 order by pr.created_at desc limit 100`, [sellerId])

export async function createApiKey(db: Db, sellerId: string, name: string) {
  const key = secret('bp')
  await db.query('insert into api_keys (seller_id, name, key_hash, prefix) values ($1,$2,$3,$4)',
    [sellerId, name.trim() || 'key', sha256(key), key.slice(0, 7)])
  return key
}

export async function sellerForKey(db: Db, key: string) {
  const row = await one(db, `select s.id, s.status from api_keys k join sellers s on s.id = k.seller_id
    where k.key_hash = $1 and k.revoked_at is null`, [sha256(key)])
  if (!row || row.status !== 'approved') return undefined
  return row.id as string
}

export async function addEndpoint(db: Db, sellerId: string, url: string, check = assertPublicUrl) {
  await check(url)
  const signing = secret('whsec')
  await db.query('insert into webhook_endpoints (seller_id, url, secret) values ($1,$2,$3)', [sellerId, url, signing])
  return signing
}

/** Links that let a buyer see their orders for one hour, mailed to that address. */
export async function portalLinks(db: Db, email: string, publicUrl: string) {
  const address = email.trim().toLowerCase()
  const links: { seller: string; token: string }[] = []
  await transaction(db, async (tx) => {
    for (const c of await rows(tx, `select c.id, s.name from customers c join sellers s on s.id = c.seller_id
        where c.email = $1 limit 20`, [address])) {
      const token = secret('portal')
      await tx.query(`update customers set portal_token_hash = $2, portal_expires_at = now() + interval '1 hour' where id = $1`, [c.id, sha256(token)])
      links.push({ seller: c.name, token })
    }
    if (links.length)
      await queueMail(tx, address, '[BlackPay] 내 주문 링크',
        `한 시간 동안 열 수 있어요.\n\n${links.map((l) => `${l.seller}: ${publicUrl}/portal/${l.token}`).join('\n')}\n`)
  })
  return links
}

export const customerForToken = (db: Db, token: string) => one(db, `select c.id, c.email, s.name as seller_name from customers c
  join sellers s on s.id = c.seller_id where c.portal_token_hash = $1 and c.portal_expires_at > now()`, [sha256(token)])
