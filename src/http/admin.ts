import * as accounting from '../core/accounting.ts'
import * as accounts from '../core/accounts.ts'
import { balance } from '../core/ledger.ts'
import { decidePayout } from '../core/payouts.ts'
import { reconcile } from '../core/reconcile.ts'
import { clearSecondFactor } from '../core/recovery.ts'
import { refund } from '../core/refunds.ts'
import { open } from '../core/security.ts'
import { one, rows } from '../db.ts'
import { AppError, dollars, secret } from '../util.ts'
import { html } from './html.ts'
import { redirect, type Request, type Response, type Route } from './kit.ts'
import { action, admin, csrf, day, view, type Me } from './shared.ts'

const download = (name: string, body: string): Response => ({
  status: 200, body,
  headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` },
})
const period = (req: Request) => req.url.searchParams.get('month') || req.ctx.now().toISOString().slice(0, 7)
const query = (req: Request) => (req.url.searchParams.get('q') ?? '').trim().toLowerCase()
const search = (label: string, value: string) => html`<form method="get"><label for="q">${label}</label><input id="q" name="q" value="${value}"><button>찾기</button></form>`

async function home(req: Request, me: Me) {
  const db = req.ctx.db
  const sellers = await rows(db, `select s.*, u.email from sellers s join users u on u.id = s.owner_id
    order by (s.status = 'pending') desc, s.created_at desc limit 100`)
  const payouts = await rows(db, `select p.*, s.name from payouts p join sellers s on s.id = p.seller_id where p.status = 'pending' order by p.created_at limit 100`)
  const disputes = await rows(db, `select d.*, s.name, o.id as order_id from disputes d join orders o on o.id = d.order_id join sellers s on s.id = o.seller_id where d.status = 'open' order by d.created_at limit 100`)
  const totals = await rows(db, 'select account, sum(amount_cents) as total from ledger_entries group by account order by account')
  return view(req, me, '운영', html`<h2>판매자</h2><ul>${sellers.map((s) => html`<li><strong><a href="/admin/sellers/${s.id}">${s.name}</a></strong> · ${s.status}
<p class="sub">${s.email} · ${s.website}</p><p>${s.description}</p>
${action(me, `/admin/sellers/${s.id}`, '승인하기', html`<input type="hidden" name="status" value="approved">`)}
${action(me, `/admin/sellers/${s.id}`, s.status === 'approved' ? '정지하기' : '거절하기', html`<input type="hidden" name="status" value="${s.status === 'approved' ? 'suspended' : 'rejected'}"><label>사유<input name="reason" required></label>`)}</li>`)}</ul>
<h2>보낼 정산</h2><ul>${payouts.map((p) => html`<li>${p.name} · ${dollars(p.amount_cents)}
${p.account_changed ? html`<p><strong>만든 뒤에 계좌가 바뀌었어요. 보내기 전에 판매자에게 확인해 주세요.</strong></p>` : ''}
<p class="sub">${p.account ? Object.values(JSON.parse(open(p.account, req.config.payoutKey))).join(' · ') : ''}</p>
${action(me, `/admin/payouts/${p.id}`, '보냄으로 표시하기', html`<input type="hidden" name="result" value="paid"><label>송금 번호<input name="reference" required></label>`)}
${action(me, `/admin/payouts/${p.id}`, '실패로 표시하기', html`<input type="hidden" name="result" value="failed"><label>사유<input name="reference" required></label>`)}</li>`)}</ul>
<h2>열린 분쟁</h2><ul>${disputes.map((d) => html`<li><a href="/admin/orders/${d.order_id}">${d.name} · ${dollars(d.amount_cents)}</a> <code>${d.id}</code></li>`)}</ul>
${action(me, '/admin/reconcile', '결제사와 대조하기')}
<h2>원장 합계</h2><ul>${totals.map((t) => html`<li>${t.account} ${dollars(t.total)}</li>`)}</ul>`)
}

export const adminRoutes: Route[] = [
  ['GET', /^\/admin$/, admin(home)],
  ['POST', /^\/admin\/sellers\/([\w-]+)$/, admin(async (req, me, input) => {
    if (!['approved', 'rejected', 'suspended'].includes(input.status)) throw new AppError('bad_status', '상태를 확인해 주세요')
    await accounts.reviewSeller(req.ctx.db, req.params[0], input.status as 'approved', input.reason ?? '', me.user_id)
    return redirect('/admin')
  })],
  ['GET', /^\/admin\/sellers\/([\w-]+)$/, admin(async (req, me) => {
    const db = req.ctx.db
    const s = await one(db, `select s.*, u.email from sellers s join users u on u.id = s.owner_id where s.id::text = $1`, [req.params[0]])
    if (!s) throw new AppError('not_found', '판매자를 찾지 못했어요', 404)
    const b = await balance(db, s.id, req.ctx.now())
    const sold = (await one(db, `select count(*) as orders, coalesce(sum(total_cents),0) as total, coalesce(sum(refunded_cents),0) as refunded,
      count(*) filter (where status in ('disputed','lost')) as disputes from orders where seller_id = $1`, [s.id]))!
    const payouts = await rows(db, 'select * from payouts where seller_id = $1 order by created_at desc limit 20', [s.id])
    return view(req, me, s.name, html`<p class="sub">${s.status} · ${s.email} · ${s.website}</p>
<section><p>주문 ${sold.orders}건 · ${dollars(sold.total)}</p><p>환불 ${dollars(sold.refunded)} · 분쟁 ${sold.disputes}건</p>
<p>지급 가능 ${dollars(b.available)} · 보류 ${dollars(b.held)} · 적립 ${dollars(b.reserve)}</p></section>
<h2>정산</h2><ul>${payouts.map((p) => html`<li>${day(p.created_at)} · ${dollars(p.amount_cents)} · ${p.status}<p class="sub">${p.reference}</p></li>`)}</ul>`)
  })],
  ['GET', /^\/admin\/orders$/, admin(async (req, me) => {
    const q = query(req)
    const found = await rows(req.ctx.db, `select o.*, c.email, s.name from orders o join customers c on c.id = o.customer_id
      join sellers s on s.id = o.seller_id where $1 = '' or c.email = $1 or o.id::text = $1 or o.provider_payment_id = $1
      order by o.created_at desc limit 50`, [q])
    return view(req, me, '주문 검색', html`${search('구매자 메일, 주문 번호, 결제 번호', q)}
<ul>${found.map((o) => html`<li><a href="/admin/orders/${o.id}">${day(o.created_at)} · ${o.email} · ${dollars(o.total_cents)}</a><p class="sub">${o.name} · ${o.status} · ${o.country}</p></li>`)}</ul>`)
  })],
  ['GET', /^\/admin\/orders\/([\w-]+)$/, admin(async (req, me) => {
    const db = req.ctx.db
    const o = await one(db, `select o.*, c.email, s.name from orders o join customers c on c.id = o.customer_id
      join sellers s on s.id = o.seller_id where o.id::text = $1`, [req.params[0]])
    if (!o) throw new AppError('not_found', '주문을 찾지 못했어요', 404)
    const entries = await rows(db, 'select * from ledger_entries where order_id = $1 order by id limit 100', [o.id])
    const refunds = await rows(db, 'select * from refunds where order_id = $1 order by created_at limit 50', [o.id])
    return view(req, me, '주문', html`<section><p>${o.name} · ${o.email}</p><p>${dollars(o.total_cents)} (세금 ${dollars(o.tax_cents)}, 수수료 ${dollars(o.fee_cents)}) · ${o.status}</p>
<p class="sub">${o.country} ${o.region} · ${o.provider_payment_id}</p></section>
${['paid', 'partially_refunded'].includes(o.status) ? action(me, `/admin/orders/${o.id}/refund`, `${dollars(o.total_cents - o.refunded_cents)} 환불하기`, html`<input type="hidden" name="key" value="${secret('adm')}">`) : ''}
<h2>환불</h2><ul>${refunds.map((r) => html`<li>${dollars(r.amount_cents)} · ${r.status}</li>`)}</ul>
<h2>원장</h2><ul>${entries.map((e) => html`<li>${e.memo} · ${e.account} ${dollars(e.amount_cents)}</li>`)}</ul>`)
  })],
  ['POST', /^\/admin\/orders\/([\w-]+)\/refund$/, admin(async (req, me, input) => {
    await refund(req.ctx, req.params[0], { key: input.key })
    await req.ctx.db.query(`insert into audit_log (actor, action, target) values ($1,'admin_refund',$2)`, [me.user_id, req.params[0]])
    return redirect(`/admin/orders/${req.params[0]}`)
  })],
  ['POST', /^\/admin\/payouts\/([\w-]+)$/, admin(async (req, me, input) => {
    await decidePayout(req.ctx, req.params[0], input.result === 'paid', input.reference ?? '', me.user_id)
    return redirect('/admin')
  })],
  ['POST', /^\/admin\/reconcile$/, admin(async (req, me) => {
    const issues = await reconcile(req.ctx)
    return view(req, me, '대조 결과', issues.length ? html`<ul>${issues.map((i) => html`<li>${i}</li>`)}</ul>` : html`<p>최근 30일 주문과 원장에서 어긋난 것이 없어요.</p>`)
  })],
  ['GET', /^\/admin\/accounting$/, admin(async (req, me) => {
    const at = period(req)
    const report = await accounting.taxReport(req.ctx.db, at)
    const owed = await accounting.taxOwed(req.ctx.db)
    return view(req, me, '회계', html`<form method="get"><label for="month">달 (UTC)</label><input id="month" name="month" type="month" value="${at}"><button>보기</button></form>
<p><a href="/admin/accounting/tax.csv?month=${at}">나라별 세금 내려받기</a></p><p><a href="/admin/accounting/journal.csv?month=${at}">분개장 내려받기</a></p>
<h2>${at} 나라별</h2><ul>${report.map((r) => html`<li><strong>${r.country} ${r.region}</strong><p class="sub">결제 ${dollars(r.gross)} · 세금 뺀 매출 ${dollars(r.gross - r.tax)} · 세금 ${dollars(r.tax)} · 납부 ${dollars(r.paid)}</p></li>`)}</ul>
<h2>아직 안 낸 세금 (전체 기간)</h2><ul>${owed.map((r) => html`<li>${r.country} ${r.region} · ${dollars(r.owed)}</li>`)}</ul>
<h2>납부 기록하기</h2><p class="sub">세무 당국에 낸 뒤에 기록해요. 여기서 돈이 나가지는 않아요.</p>
<form method="post" action="/admin/accounting/payments">${csrf(me)}<label for="country">나라 코드</label><input id="country" name="country" maxlength="2" required>
<label for="region">주 코드 (있으면)</label><input id="region" name="region" maxlength="3"><label for="period">신고 달</label><input id="period" name="period" type="month" required>
<label for="amount">금액 (USD)</label><input id="amount" name="amount" type="number" min="0.01" step="0.01" required>
<label for="reference">납부 번호</label><input id="reference" name="reference" required>
<label><input type="checkbox" name="more" value="yes"> 남은 세금보다 커도 기록해요</label><button>기록하기</button></form>
<h2>납부 기록</h2><ul>${(await accounting.taxPayments(req.ctx.db)).map((p) => html`<li>${p.country} ${p.region} · ${p.period} · ${dollars(p.amount_cents)}<p class="sub">${p.reference}</p>
${action(me, `/admin/accounting/payments/${p.id}/cancel`, '잘못 적었어요, 취소하기')}</li>`)}</ul>`)
  })],
  ['GET', /^\/admin\/accounting\/tax\.csv$/, admin(async (req) => {
    const at = period(req)
    return download(`tax-${accounting.month(at) && at}.csv`, accounting.taxCsv(at, await accounting.taxReport(req.ctx.db, at)))
  })],
  ['GET', /^\/admin\/accounting\/journal\.csv$/, admin(async (req) => {
    const at = period(req)
    const found = await accounting.journal(req.ctx.db, at)
    return download(`journal-${at}.csv`, accounting.journalCsv(found))
  })],
  ['POST', /^\/admin\/accounting\/payments$/, admin(async (req, me, input) => {
    await accounting.recordTaxPayment(req.ctx.db, {
      country: input.country ?? '', region: input.region, period: input.period ?? '',
      amountCents: Math.round(Number(input.amount) * 100), reference: input.reference ?? '', more: input.more === 'yes',
    }, me.user_id, req.ctx.now())
    return redirect('/admin/accounting')
  })],
  ['POST', /^\/admin\/accounting\/payments\/([\w-]+)\/cancel$/, admin(async (req, me) => {
    await accounting.cancelTaxPayment(req.ctx.db, req.params[0], me.user_id, req.ctx.now())
    return redirect('/admin/accounting')
  })],
  ['GET', /^\/admin\/users$/, admin(async (req, me) => {
    const q = query(req)
    const found = q ? await rows(req.ctx.db, 'select id, email, totp_enabled, email_verified, is_admin from users where email = $1', [q]) : []
    return view(req, me, '사용자', html`${search('메일', q)}<ul>${found.map((u) => html`<li>${u.email}${u.is_admin ? ' · 운영자' : ''}
<p class="sub">메일 확인 ${u.email_verified ? '됨' : '안 됨'} · 2차 인증 ${u.totp_enabled ? '켜짐' : '꺼짐'}</p>
${u.totp_enabled && u.id !== me.user_id ? action(me, `/admin/users/${u.id}/clear-2fa`, '2차 인증 끄기', html`<label>본인 확인 방법<input name="reason" required></label>`) : ''}</li>`)}</ul>`)
  })],
  ['POST', /^\/admin\/users\/([\w-]+)\/clear-2fa$/, admin(async (req, me, input) => {
    if (req.params[0] === me.user_id) throw new AppError('not_allowed', '내 2차 인증은 다른 운영자가 꺼야 해요', 403)
    await clearSecondFactor(req.ctx.db, req.params[0], me.user_id, input.reason ?? '', req.ctx.now())
    return redirect('/admin/users')
  })],
  ['GET', /^\/admin\/failures$/, admin(async (req, me) => {
    const db = req.ctx.db
    const mail = await rows(db, 'select recipient, subject, attempts from emails where sent_at is null and attempts > 0 order by created_at desc limit 50')
    const hooks = await rows(db, `select d.event, d.last_status, d.attempts, s.name from webhook_deliveries d
      join webhook_endpoints e on e.id = d.endpoint_id join sellers s on s.id = e.seller_id
      where d.delivered_at is null and d.attempts > 0 order by d.created_at desc limit 50`)
    const refunds = await rows(db, `select r.order_id, r.amount_cents, r.status from refunds r where r.status <> 'done' order by r.created_at desc limit 50`)
    return view(req, me, '실패', html`<h2>메일</h2><ul>${mail.map((m) => html`<li>${m.recipient} · ${m.subject} · ${m.attempts}번</li>`)}</ul>
<h2>웹훅</h2><ul>${hooks.map((h) => html`<li>${h.name} · ${h.event} · 응답 ${h.last_status} · ${h.attempts}번</li>`)}</ul>
<h2>끝나지 않은 환불</h2><ul>${refunds.map((r) => html`<li><a href="/admin/orders/${r.order_id}">${dollars(r.amount_cents)} · ${r.status}</a></li>`)}</ul>`)
  })],
  ['GET', /^\/admin\/audit$/, admin(async (req, me) => {
    const found = await rows(req.ctx.db, 'select a.*, u.email from audit_log a left join users u on u.id = a.actor order by a.id desc limit 100')
    return view(req, me, '기록', html`<ul>${found.map((a) => html`<li>${a.created_at.toISOString().slice(0, 16)} · ${a.action}<p class="sub">${a.email ?? '시스템'} · ${a.target} · ${a.detail}</p></li>`)}</ul>`)
  })],
]
