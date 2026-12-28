import * as accounts from '../core/accounts.ts'
import { AppError } from '../util.ts'
import { html, Html, page } from './html.ts'
import { form, htmlResponse, redirect, type Request, type Response } from './kit.ts'

export type Me = Record<string, any>
export type Handler = (req: Request, me: Me, input: Record<string, string>) => Promise<Response>

/** Signed-in pages. A POST must carry the session's CSRF token. */
export const signedIn = (run: Handler) => async (req: Request) => {
  const me = await accounts.session(req.ctx.db, req.cookies.session ?? '')
  if (!me) return redirect('/login')
  const input = req.method === 'POST' ? req.fields ?? form(req) : {}
  if (req.method === 'POST' && input.csrf !== me.csrf) throw new AppError('csrf', '화면을 새로 고친 뒤 다시 해 주세요', 403)
  return run(req, me, input)
}
export const seller = (run: Handler) => signedIn(async (req, me, input) =>
  me.seller_status === 'approved' ? run(req, me, input) : redirect('/dashboard'))
export const admin = (run: Handler) => signedIn(async (req, me, input) => {
  if (!me.is_admin) throw new AppError('not_found', '없는 주소예요', 404)
  if (!me.totp_enabled) return redirect('/dashboard/security')
  return run(req, me, input)
})

export const day = (d: Date) => d.toISOString().slice(0, 10)
export const csrf = (me: Me) => html`<input type="hidden" name="csrf" value="${me.csrf}">`
export const action = (me: Me, to: string, label: string, extra: Html | string = '') =>
  html`<form method="post" action="${to}">${csrf(me)}${extra}<button>${label}</button></form>`

export function view(req: Request, me: Me, title: string, body: Html) {
  const links = me.seller_status === 'approved'
    ? [['/dashboard', '홈'], ['/dashboard/security', '보안'], ['/dashboard/products', '상품'], ['/dashboard/orders', '주문'], ['/dashboard/subscriptions', '구독'], ['/dashboard/discounts', '할인'], ['/dashboard/affiliates', '제휴'], ['/dashboard/emails', '소식 메일'], ['/dashboard/store', '스토어'], ['/dashboard/payouts', '정산'], ['/dashboard/developers', '개발']]
    : [['/dashboard', '홈'], ['/dashboard/security', '보안']]
  if (me.is_admin) links.push(['/admin', '운영'], ['/admin/orders', '주문 검색'], ['/admin/accounting', '회계'], ['/admin/users', '사용자'], ['/admin/failures', '실패'], ['/admin/audit', '기록'])
  const here = req.url.pathname
  const at = (to: string) => here === to || (to !== '/dashboard' && to !== '/admin' && here.startsWith(`${to}/`))
  const side = html`${links.map(([to, label]) => html`<a href="${to}"${at(to) ? new Html(' aria-current="page"') : ''}>${label}</a>`)}${action(me, '/logout', '로그아웃')}`
  return htmlResponse(page(title, body, { side, test: req.ctx.provider.name === 'fake' }))
}
