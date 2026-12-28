import * as accounts from '../core/accounts.ts'
import { handleProviderEvent } from '../core/events.ts'
import { completePayment, getCheckout, startPayment } from '../core/sales.ts'
import { setCancelled } from '../core/subscriptions.ts'
import { one, rows } from '../db.ts'
import type { FakeProvider } from '../providers/fake.ts'
import { AppError, dollars } from '../util.ts'
import { html, Html, page } from './html.ts'
import { form, htmlResponse, json, limit, redirect, type Request, type Route } from './kit.ts'

const COUNTRIES = [['KR', '대한민국'], ['US', '미국'], ['JP', '일본'], ['GB', '영국'], ['DE', '독일'], ['SG', '싱가포르'], ['AU', '호주'], ['CA', '캐나다']]
const every = (interval: string | null) => (interval === 'month' ? '매달' : interval === 'year' ? '매년' : '')
const test = (req: Request) => req.ctx.provider.name === 'fake'

async function checkoutOr404(req: Request) {
  const c = await getCheckout(req.ctx.db, req.params[0])
  if (!c) throw new AppError('not_found', '결제창을 찾지 못했어요', 404)
  return c
}

const summary = (c: Record<string, any>) => html`<section><strong>${c.product_name}</strong>
<p class="sub">${c.description}</p><p>${every(c.interval)} ${dollars(c.amount_cents)}</p>
<p class="sub">${c.seller_name}의 상품을 BlackPay가 판매자로서 팔아요.</p></section>`

async function portalCustomer(req: Request) {
  const customer = await accounts.customerForToken(req.ctx.db, req.params[0])
  if (!customer) throw new AppError('expired_link', '링크가 만료됐어요. 다시 받아 주세요', 410)
  return customer
}

/** The one live subscription named in the address, if it is this buyer's. */
async function cardSubscription(req: Request) {
  const customer = await portalCustomer(req)
  const s = await one(req.ctx.db, `select id, provider_customer_id from subscriptions where id::text = $1 and customer_id = $2
    and status <> 'expired' and provider_customer_id is not null`, [req.params[1], customer.id])
  if (!s) throw new AppError('no_card', '카드를 바꿀 수 있는 구독을 찾지 못했어요', 404)
  return s
}

// Only this subscription: another one under the same address may belong to someone else's card.
async function saveCard(req: Request, s: Record<string, any>, setupId: string) {
  const setup = await req.ctx.provider.getSetup(setupId)
  if (!setup.succeeded || setup.customerId !== s.provider_customer_id || !setup.methodId)
    throw new AppError('card_failed', '카드를 저장하지 못했어요. 다시 해 주세요')
  // A failed renewal is tried again with the new card at the next run.
  await req.ctx.db.query(`update subscriptions set provider_method_id = $2,
    next_attempt_at = case when status = 'past_due' then null else next_attempt_at end where id = $1`, [s.id, setup.methodId])
  return redirect(`/portal/${req.params[0]}`)
}

/** Stripe's own fields, confirmed by Stripe's own script. `config` is escaped JSON. */
const stripeScript = (config: string, confirm: 'confirmPayment' | 'confirmSetup') => new Html(`<script src="https://js.stripe.com/v3/"></script><script>
const config=${config},stripe=Stripe(config.key),elements=stripe.elements({clientSecret:config.secret});
elements.create('payment').mount('#card');
document.getElementById('pay').addEventListener('submit',async(e)=>{e.preventDefault();
const {error}=await stripe.${confirm}({elements,confirmParams:{return_url:config.returnUrl}});
if(error)document.getElementById('error').textContent=error.message;});
</script>`)

export const buyerRoutes: Route[] = [
  ['GET', /^\/checkout\/([\w-]+)$/, async (req) => {
    const c = await checkoutOr404(req)
    if (c.status === 'complete') return redirect(`/checkout/${c.id}/done`)
    return htmlResponse(page('결제', html`${summary(c)}<form method="post">
<label for="email">메일</label><input id="email" name="email" type="email" required value="${c.email}">
<label for="country">나라</label><select id="country" name="country">${COUNTRIES.map(([code, name]) => html`<option value="${code}">${name}</option>`)}</select>
<label for="postal">우편번호 (미국·캐나다)</label><input id="postal" name="postal" autocomplete="postal-code" maxlength="12">
<label for="region">주 코드 (미국·캐나다, 예: NY, ON)</label><input id="region" name="region" maxlength="3">
<button>다음: 금액 확인</button></form>`, { test: test(req) }))
  }],
  ['POST', /^\/checkout\/([\w-]+)$/, async (req) => {
    limit(`pay:${req.ip}`, 20)
    const input = form(req)
    const started = await startPayment(req.ctx, req.params[0], { email: input.email ?? '', country: input.country ?? '', postal: input.postal, region: input.region })
    const c = await checkoutOr404(req)
    const totals = html`<section><p>상품 ${dollars(started.subtotal)}</p><p>세금 ${dollars(started.tax)}</p>
<p><strong>합계 ${dollars(started.total)}</strong></p>
${c.interval ? html`<p class="sub">${every(c.interval)} 자동으로 결제돼요. 언제든 해지할 수 있어요.</p>` : ''}</section>`
    const consent = html`<p class="sub">결제하면 <a href="/terms">구매자 약관</a>에 동의하게 돼요.</p>`
    if (test(req)) {
      return htmlResponse(page('금액 확인', html`${summary(c)}${totals}${consent}
<form method="post" action="/checkout/${c.id}/test-pay"><button>시험 결제하기</button></form>`, { test: true }))
    }
    // Card fields are Stripe's own, inside this page. We never see the card number.
    const config = JSON.stringify({ key: req.config.stripePublishableKey, secret: started.payment.clientSecret, returnUrl: `${req.config.publicUrl}/checkout/${c.id}/done` }).replace(/</g, '\\u003c')
    return htmlResponse(page('결제', html`${summary(c)}${totals}<form id="pay"><div id="card"></div><p id="error" role="alert"></p>${consent}<button>${dollars(started.total)} 결제하기</button></form>`, {
      script: stripeScript(config, 'confirmPayment'),
    }))
  }],
  ['POST', /^\/checkout\/([\w-]+)\/test-pay$/, async (req) => {
    if (!test(req)) throw new AppError('not_found', '없는 주소예요', 404)
    const c = await checkoutOr404(req)
    if (!c.provider_payment_id) return redirect(`/checkout/${c.id}`)
    ;(req.ctx.provider as FakeProvider).succeed(c.provider_payment_id)
    await completePayment(req.ctx, c.provider_payment_id)
    return redirect(`/checkout/${c.id}/done`)
  }],
  ['GET', /^\/checkout\/([\w-]+)\/done$/, async (req) => {
    const c = await checkoutOr404(req)
    const paymentId = req.url.searchParams.get('payment_intent') ?? c.provider_payment_id
    if (paymentId && c.status !== 'complete') await completePayment(req.ctx, paymentId)
    const order = await one(req.ctx.db, 'select * from orders where checkout_id = $1', [c.id])
    if (!order) return htmlResponse(page('결제 확인 중', html`<p>아직 확정되지 않았어요. 잠시 뒤 새로 고쳐 주세요.</p><p><a href="/checkout/${c.id}">결제창으로 돌아가기</a></p>`))
    return htmlResponse(page('결제가 끝났어요', html`<section><p>${c.product_name} · ${dollars(order.total_cents)}</p>
<p class="sub">주문 번호 ${order.id}</p><p>라이선스 키 <code>${order.license_key}</code></p></section>
${c.success_url ? html`<p><a href="${c.success_url}">판매자 페이지로 돌아가기</a></p>` : ''}`, { test: test(req) }))
  }],
  ['POST', /^\/webhooks\/stripe$/, async (req) => {
    if (req.ctx.provider.name !== 'stripe') throw new AppError('not_found', '없는 주소예요', 404)
    await handleProviderEvent(req.ctx, req.ctx.provider.parseWebhook(req.body, String(req.headers['stripe-signature'] ?? '')))
    return json({ received: true })
  }],
  // Buyers reach their orders by a link mailed to them. Test mode also shows it.
  ['GET', /^\/portal$/, async (req) => htmlResponse(page('내 주문 찾기', html`<form method="post"><label for="email">결제한 메일</label>
<input id="email" name="email" type="email" required><button>링크 받기</button></form>`, { test: test(req) }))],
  ['POST', /^\/portal$/, async (req) => {
    limit(`portal:${req.ip}`)
    const email = (form(req).email ?? '').trim().toLowerCase()
    limit(`portal-mail:${email}`, 3, 3_600_000)
    const links = await accounts.portalLinks(req.ctx.db, email, req.config.publicUrl)
    // The same answer whether or not the address has orders.
    return htmlResponse(page('메일을 확인해 주세요', html`<p>결제한 주문이 있으면 링크를 보냈어요.</p>
${test(req) && links.length ? html`<ul>${links.map((l) => html`<li><a href="/portal/${l.token}">${l.seller} 주문 보기</a></li>`)}</ul>` : ''}`, { test: test(req) }))
  }],
  ['GET', /^\/portal\/([\w-]+)\/subscriptions\/([\w-]+)\/card$/, async (req) => {
    const s = await cardSubscription(req)
    const path = `/portal/${req.params[0]}/subscriptions/${s.id}/card`
    const setup = await req.ctx.provider.createSetup(s.provider_customer_id)
    if (test(req)) {
      return htmlResponse(page('카드 바꾸기', html`<form method="post" action="${path}">
<input type="hidden" name="setup" value="${setup.setupId}"><button>시험 카드로 바꾸기</button></form>`, { test: true }))
    }
    const config = JSON.stringify({ key: req.config.stripePublishableKey, secret: setup.clientSecret, returnUrl: `${req.config.publicUrl}${path}/done` }).replace(/</g, '\\u003c')
    return htmlResponse(page('카드 바꾸기', html`<form id="pay"><div id="card"></div><p id="error" role="alert"></p><button>카드 저장하기</button></form>`,
      { script: stripeScript(config, 'confirmSetup') }))
  }],
  ['POST', /^\/portal\/([\w-]+)\/subscriptions\/([\w-]+)\/card$/, async (req) => saveCard(req, await cardSubscription(req), form(req).setup ?? '')],
  ['GET', /^\/portal\/([\w-]+)\/subscriptions\/([\w-]+)\/card\/done$/, async (req) => saveCard(req, await cardSubscription(req), req.url.searchParams.get('setup_intent') ?? '')],
  ['GET', /^\/portal\/([\w-]+)\/orders\/([\w-]+)$/, async (req) => {
    const customer = await portalCustomer(req)
    const o = await one(req.ctx.db, `select o.*, pr.name, s.name as seller from orders o join prices p on p.id = o.price_id
      join products pr on pr.id = p.product_id join sellers s on s.id = o.seller_id where o.id::text = $1 and o.customer_id = $2`, [req.params[1], customer.id])
    if (!o) throw new AppError('not_found', '주문을 찾지 못했어요', 404)
    return htmlResponse(page('영수증', html`<section><p>판매자 BlackPay · 공급자 ${o.seller}</p><p class="sub">주문 ${o.id} · ${o.created_at.toISOString().slice(0, 10)} · ${customer.email} · ${o.country} ${o.region}</p></section>
<section><p>${o.name} ${dollars(o.subtotal_cents)}</p><p>세금 ${dollars(o.tax_cents)}</p><p><strong>합계 ${dollars(o.total_cents)}</strong></p>
${o.refunded_cents ? html`<p>환불 ${dollars(o.refunded_cents)}</p>` : ''}</section><p class="sub">법정 세금계산서가 아니에요.</p>`, { test: test(req) }))
  }],
  ['GET', /^\/portal\/([\w-]+)$/, async (req) => {
    const customer = await accounts.customerForToken(req.ctx.db, req.params[0])
    if (!customer) throw new AppError('expired_link', '링크가 만료됐어요. 다시 받아 주세요', 410)
    const orders = await rows(req.ctx.db, 'select * from orders where customer_id = $1 order by created_at desc limit 100', [customer.id])
    const subs = await rows(req.ctx.db, `select s.*, pr.name, p.amount_cents, p.interval from subscriptions s
      join prices p on p.id = s.price_id join products pr on pr.id = p.product_id where s.customer_id = $1 order by s.created_at desc limit 50`, [customer.id])
    return htmlResponse(page(`${customer.seller_name} 주문`, html`
<h2>구독</h2>${subs.length ? html`<ul>${subs.map((s) => html`<li><strong>${s.name}</strong> ${every(s.interval)} ${dollars(s.amount_cents)}
<p class="sub">${s.status === 'cancelled' ? '해지했어요. 이용 종료일' : s.status === 'expired' ? '끝난 구독이에요' : '다음 결제일'} ${s.status === 'expired' ? '' : s.current_period_end.toISOString().slice(0, 10)}</p>
${s.status === 'expired' ? '' : html`<form method="post" action="/portal/${req.params[0]}/subscriptions/${s.id}/${s.status === 'cancelled' ? 'resume' : 'cancel'}">
<button>${s.status === 'cancelled' ? '계속 구독하기' : '구독 해지하기'}</button></form>
<p><a href="/portal/${req.params[0]}/subscriptions/${s.id}/card">카드 바꾸기</a></p>`}</li>`)}</ul>` : html`<p class="sub">구독이 없어요.</p>`}
<h2>결제 내역</h2><ul>${orders.map((o) => html`<li>${o.created_at.toISOString().slice(0, 10)} · ${dollars(o.total_cents)}
${o.refunded_cents ? html` · 환불 ${dollars(o.refunded_cents)}` : ''}<p><a href="/portal/${req.params[0]}/orders/${o.id}">영수증 보기</a></p><p class="sub">라이선스 키 <code>${o.license_key}</code></p></li>`)}</ul>`))
  }],
  ['POST', /^\/portal\/([\w-]+)\/subscriptions\/([\w-]+)\/(cancel|resume)$/, async (req) => {
    const customer = await accounts.customerForToken(req.ctx.db, req.params[0])
    if (!customer) throw new AppError('expired_link', '링크가 만료됐어요. 다시 받아 주세요', 410)
    await setCancelled(req.ctx, req.params[1], { customerId: customer.id }, req.params[2] === 'cancel')
    return redirect(`/portal/${req.params[0]}`)
  }],
]
