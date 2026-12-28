import * as accounts from '../core/accounts.ts'
import { refund } from '../core/refunds.ts'
import { createCheckout, publicOrder } from '../core/sales.ts'
import { setCancelled } from '../core/subscriptions.ts'
import { one, rows } from '../db.ts'
import { AppError, sha256 } from '../util.ts'
import { json, type Request, type Response, type Route } from './kit.ts'

const api = (run: (req: Request, sellerId: string, body: any) => Promise<Response>) => async (req: Request) => {
  const key = req.headers.authorization?.replace(/^Bearer /, '') ?? ''
  const sellerId = await accounts.sellerForKey(req.ctx.db, key)
  if (!sellerId) throw new AppError('unauthorized', 'API 키를 확인해 주세요', 401)
  let body: any = {}
  if (req.body) {
    try { body = JSON.parse(req.body) } catch { throw new AppError('bad_json', '본문이 JSON 이 아니에요') }
  }
  return run(req, sellerId, body ?? {})
}

/** `?limit=` up to 100 and `?before=<created_at>` for the next page. */
function paging(req: Request) {
  const limit = Math.min(Math.max(Number(req.url.searchParams.get('limit')) || 20, 1), 100)
  const before = new Date(req.url.searchParams.get('before') ?? '9999-01-01')
  if (Number.isNaN(before.getTime())) throw new AppError('bad_cursor', 'before 값이 날짜가 아니에요')
  return { limit, before }
}

export const apiRoutes: Route[] = [
  ['GET', /^\/v1\/products$/, api(async (req, seller) => json({ data: await accounts.listProducts(req.ctx.db, seller) }))],
  ['POST', /^\/v1\/products$/, api(async (req, seller, body) => json(await accounts.createProduct(req.ctx.db, seller, {
    name: String(body.name ?? ''), description: String(body.description ?? ''), amountCents: body.amount, interval: body.interval, trialDays: body.trial_days,
  }), 201))],
  ['POST', /^\/v1\/checkouts$/, api(async (req, seller, body) => {
    const key = req.headers['idempotency-key'] as string | undefined
    const hash = sha256(req.body)
    if (key) {
      // The row is claimed before anything is made, so two requests at once cannot both make one.
      const claimed = await one(req.ctx.db, `insert into idempotency (seller_id, key, request_hash) values ($1,$2,$3)
        on conflict do nothing returning key`, [seller, key, hash])
      if (!claimed) {
        const saved = await one(req.ctx.db, 'select response, request_hash from idempotency where seller_id = $1 and key = $2', [seller, key])
        if (saved?.request_hash !== hash) throw new AppError('key_reused', '같은 Idempotency-Key 로 다른 요청을 보냈어요', 422)
        if (!saved.response) throw new AppError('in_progress', '같은 요청을 처리하고 있어요', 409)
        return json(saved.response, 200)
      }
    }
    try {
      const checkout = await createCheckout(req.ctx, seller, {
        priceId: String(body.price_id ?? ''), email: body.email, custom: body.custom, successUrl: body.success_url, affiliate: body.affiliate,
      })
      const response = { id: checkout.id, url: `${req.config.publicUrl}/checkout/${checkout.id}`, expires_at: checkout.expires_at }
      if (key) await req.ctx.db.query('update idempotency set response = $3 where seller_id = $1 and key = $2', [seller, key, response])
      return json(response, 201)
    } catch (error) {
      if (key) await req.ctx.db.query('delete from idempotency where seller_id = $1 and key = $2 and response is null', [seller, key])
      throw error
    }
  })],
  ['GET', /^\/v1\/orders$/, api(async (req, seller) => {
    const { limit, before } = paging(req)
    const found = await rows(req.ctx.db, `select * from orders where seller_id = $1 and created_at < $2
      order by created_at desc limit $3`, [seller, before, limit])
    return json({ data: found.map(publicOrder), next_before: found.length === limit ? found.at(-1)!.created_at : null })
  })],
  ['GET', /^\/v1\/orders\/([\w-]+)$/, api(async (req, seller) => {
    const order = await one(req.ctx.db, 'select * from orders where id::text = $1 and seller_id = $2', [req.params[0], seller])
    if (!order) throw new AppError('not_found', '주문을 찾지 못했어요', 404)
    return json(publicOrder(order))
  })],
  ['POST', /^\/v1\/orders\/([\w-]+)\/refund$/, api(async (req, seller, body) => {
    const key = req.headers['idempotency-key'] as string | undefined
    if (!key) throw new AppError('idempotency_required', 'Idempotency-Key 헤더가 필요해요')
    return json(publicOrder(await refund(req.ctx, req.params[0], { amount: body.amount, key, sellerId: seller })))
  })],
  ['GET', /^\/v1\/subscriptions$/, api(async (req, seller) => {
    const { limit, before } = paging(req)
    return json({ data: await rows(req.ctx.db, `select s.id, s.status, s.current_period_end, s.price_id, c.email, s.created_at
      from subscriptions s join customers c on c.id = s.customer_id where s.seller_id = $1 and s.created_at < $2
      order by s.created_at desc limit $3`, [seller, before, limit]) })
  })],
  ['POST', /^\/v1\/subscriptions\/([\w-]+)\/(cancel|resume)$/, api(async (req, seller) =>
    json(await setCancelled(req.ctx, req.params[0], { sellerId: seller }, req.params[1] === 'cancel')))],
  ['POST', /^\/v1\/licenses\/validate$/, api(async (req, seller, body) => {
    // A subscription (also one still on its free trial) is judged by the subscription itself.
    const sub = await one(req.ctx.db, `select s.price_id, s.status, s.current_period_end,
        (select status from orders where subscription_id = s.id order by created_at desc limit 1) as last_order
      from subscriptions s where s.license_key = $1 and s.seller_id = $2`, [String(body.key ?? ''), seller])
    if (sub) {
      const live = sub.status === 'paused' ? sub.current_period_end > req.ctx.now() : sub.status !== 'expired'
      const valid = live && !['refunded', 'disputed', 'lost'].includes(sub.last_order)
      return json({ valid, price_id: valid ? sub.price_id : null })
    }
    const order = await one(req.ctx.db, `select o.status, o.price_id, s.status as subscription_status
      from orders o left join subscriptions s on s.id = o.subscription_id where o.license_key = $1 and o.seller_id = $2`,
      [String(body.key ?? ''), seller])
    const valid = !!order && ['paid', 'partially_refunded'].includes(order.status) && order.subscription_status !== 'expired'
    return json({ valid, price_id: valid ? order.price_id : null })
  })],
]
