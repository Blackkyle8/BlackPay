import { createServer, type IncomingMessage } from 'node:http'
import { session } from '../core/accounts.ts'
import type { Context } from '../core/sales.ts'
import { AppError } from '../util.ts'
import { adminRoutes } from './admin.ts'
import { apiRoutes } from './api.ts'
import { authRoutes } from './auth.ts'
import { buyerRoutes } from './buyer.ts'
import { dashboardRoutes } from './dashboard.ts'
import { html, page } from './html.ts'
import { MAX_FILE } from '../core/offers.ts'
import { clientIp, htmlResponse, json, limit, readBody, readUpload, send, type Config, type Route } from './kit.ts'
import { storeRoutes } from './store.ts'
import { legalRoutes } from './legal.ts'

const routes: Route[] = [...apiRoutes, ...storeRoutes, ...buyerRoutes, ...dashboardRoutes, ...adminRoutes, ...authRoutes, ...legalRoutes]

let uploading = 0
/** Read only for an approved seller's session, a few at a time: each is held in memory. */
async function takeUpload(ctx: Context, req: IncomingMessage, token = '') {
  const me = await session(ctx.db, token)
  if (me?.seller_status !== 'approved') throw new AppError('unauthorized', '로그인한 판매자만 올릴 수 있어요', 401)
  limit(`upload:${me.user_id}`, 20)
  if (uploading >= 3) throw new AppError('too_many', '잠시 뒤 다시 해 주세요', 429)
  uploading++
  try {
    return await readUpload(req, MAX_FILE)
  } finally {
    uploading--
  }
}

export function server(ctx: Context, config: Config) {
  return createServer(async (req, res) => {
    let url = new URL('http://local/')
    const secure = config.publicUrl.startsWith('https')
    try {
      try { url = new URL(req.url ?? '/', 'http://local') } catch { throw new AppError('bad_url', '주소를 확인해 주세요') }
      for (const [method, path, run] of routes) {
        const match = method === req.method && url.pathname.match(path)
        if (!match) continue
        const cookies = Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((c) => c[1]))
        // Only a signed-in file upload may be large; the session and token are checked by the route.
        const upload = method === 'POST' && /^\/dashboard\/products\/[\w-]+\/files$/.test(url.pathname)
          ? await takeUpload(ctx, req, cookies.session) : undefined
        return send(res, await run({
          ctx, config, method, url, params: match.slice(1), headers: req.headers, cookies, ...upload,
          body: method === 'POST' && !upload ? await readBody(req) : '',
          ip: clientIp(req.socket.remoteAddress ?? '', req.headers['x-forwarded-for'] as string | undefined, config.proxyHops ?? 0),
        }), secure)
      }
      throw new AppError('not_found', '없는 주소예요', 404)
    } catch (error) {
      const known = error instanceof AppError ? error : undefined
      if (!known) console.error(error)
      const status = known?.status ?? 500
      const message = known?.message ?? '처리하지 못했어요. 잠시 뒤 다시 해 주세요'
      send(res, url.pathname.startsWith('/v1/') || url.pathname.startsWith('/webhooks/')
        ? json({ error: { code: known?.code ?? 'internal', message } }, status)
        : htmlResponse(page('문제가 생겼어요', html`<p>${message}</p>`), status), secure)
    }
  })
}
