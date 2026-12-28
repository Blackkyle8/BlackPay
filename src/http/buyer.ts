import * as accounts from '../core/accounts.ts'
import { handleProviderEvent } from '../core/events.ts'
import { fileForPrice, filesForPrice, priceLabel } from '../core/offers.ts'
import { completePayment, completeTrial, getCheckout, hadBefore, startPayment, startTrial } from '../core/sales.ts'
import { changePlan, setCancelled, setPaused } from '../core/subscriptions.ts'
import { one, rows } from '../db.ts'
import type { FakeProvider } from '../providers/fake.ts'
import { AppError, dollars } from '../util.ts'
import { html, Html, page } from './html.ts'
import { download, form, htmlResponse, json, limit, redirect, type Request, type Route } from './kit.ts'

const COUNTRIES = [['KR', '대한민국'], ['US', '미국'], ['JP', '일본'], ['GB', '영국'], ['DE', '독일'], ['SG', '싱가포르'], ['AU', '호주'], ['CA', '캐나다']]
const every = (interval: string | null) => (interval === 'month' ? '매달' : interval === 'year' ? '매년' : '')
const test = (req: Request) => req.ctx.provider.name === 'fake'

async function checkoutOr404(req: Request) {
  const c = await getCheckout(req.ctx.db, req.params[0])
  if (!c) throw new AppError('not_found', '결제창을 찾지 못했어요', 404)
  return c
}

const summary = (c: Record<string, any>) => html`<section><h3>${c.product_name}</h3>
<p class="sub">${c.description}</p><p class="price">${priceLabel(c)}</p>
<p class="sub">${c.seller_name}의 상품을 BlackPay가 판매자로서 팔아요.</p></section>`

const fileList = (files: Record<string, any>[], base: string) => files.length
  ? html`<ul class="plain">${files.map((f) => html`<li><a class="btn quiet" href="${base}/${f.id}">${f.name} 내려받기</a></li>`)}</ul>` : ''

async function paidOrder(req: Request, c: Record<string, any>) {
  const order = await one(req.ctx.db, `select o.* from orders o left join subscriptions s on s.id = o.subscription_id
    where o.checkout_id = $1 and o.status in ('paid','partially_refunded')
      and (o.subscription_id is null or (s.status <> 'expired' and s.current_period_end > $2))`, [c.id, req.ctx.now()])
  // The checkout address works for downloads for a day; after that the buyer's own link does.
  if (!order || req.ctx.now().getTime() - order.created_at.getTime() > 86_400_000)
    throw new AppError('not_found', '내 주문 찾기에서 내려받아 주세요', 404)
  return order
}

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
    return htmlResponse(page(c.trial_days ? '무료 체험 시작' : '결제', html`${summary(c)}<section><form method="post" class="wide">
<label for="email">메일</label><input id="email" name="email" type="email" required value="${c.email}">
<label for="country">나라</label><select id="country" name="country">${COUNTRIES.map(([code, name]) => html`<option value="${code}">${name}</option>`)}</select>
<label for="postal">우편번호 (미국·캐나다)</label><input id="postal" name="postal" autocomplete="postal-code" maxlength="12">
<label for="region">주 코드 (미국·캐나다, 예: NY, ON)</label><input id="region" name="region" maxlength="3">
<label for="code">할인 코드 (있으면)</label><input id="code" name="code" maxlength="30" autocomplete="off">
<label class="check"><input type="checkbox" name="marketing" value="yes">이 판매자의 소식 메일 받기 (선택)</label>
<button>다음: 금액 확인</button></form></section>`, { test: test(req) }))
  }],
  ['POST', /^\/checkout\/([\w-]+)$/, async (req) => {
    limit(`pay:${req.ip}`, 20)
    const input = form(req)
    const buyer = { email: input.email ?? '', country: input.country ?? '', postal: input.postal, region: input.region, code: input.code, marketing: input.marketing === 'yes' }
    const c = await checkoutOr404(req)
    const consent = html`<p class="sub">진행하면 <a href="/terms">구매자 약관</a>에 동의하게 돼요.</p>`
    if (c.trial_days && !(await hadBefore(req.ctx.db, c.price_id, buyer.email))) {
      const trial = await startTrial(req.ctx, c.id, buyer)
      const terms = html`<section class="lines"><p><span>오늘 결제</span><span class="total">$0.00</span></p>
${trial.after !== trial.amount ? html`<p><span>${c.trial_days}일 뒤 첫 결제</span><span>${dollars(trial.amount)} + 세금</span></p>
<p><span>그다음부터 ${every(c.interval)}</span><span>${dollars(trial.after)} + 세금</span></p>`
        : html`<p><span>${c.trial_days}일 뒤부터 ${every(c.interval)}</span><span>${dollars(trial.amount)} + 세금</span></p>`}
<p class="sub">체험이 끝나기 전에 해지하면 결제되지 않아요.</p></section>`
      if (test(req)) {
        return htmlResponse(page('무료 체험 확인', html`${summary(c)}${terms}${consent}
<form method="post" action="/checkout/${c.id}/test-trial" class="wide"><button>시험 카드 등록하고 시작하기</button></form>`, { test: true }))
      }
      const config = JSON.stringify({ key: req.config.stripePublishableKey, secret: trial.setup.clientSecret, returnUrl: `${req.config.publicUrl}/checkout/${c.id}/trial-done` }).replace(/</g, '\\u003c')
      return htmlResponse(page('카드 등록', html`${summary(c)}${terms}<section><form id="pay" class="wide"><div id="card"></div><p id="error" role="alert"></p>${consent}<button>무료 체험 시작하기</button></form></section>`,
        { script: stripeScript(config, 'confirmSetup') }))
    }
    const started = await startPayment(req.ctx, req.params[0], buyer)
    const totals = html`<section class="lines"><p><span>상품</span><span>${dollars(c.amount_cents)}</span></p>
${started.discount ? html`<p><span>할인</span><span>-${dollars(started.discount)}</span></p>` : ''}
<p><span>세금</span><span>${dollars(started.tax)}</span></p>
<p><strong>합계</strong><span class="total">${dollars(started.total)}</span></p>
${c.interval ? html`<p class="sub">${every(c.interval)} 자동으로 결제돼요. 언제든 해지할 수 있어요.</p>` : ''}
${c.interval && started.discount && !started.forever ? html`<p class="notice">할인은 이번 결제에만 적용돼요. 다음부터는 ${dollars(c.amount_cents)} + 세금이에요.</p>` : ''}</section>`
    if (test(req)) {
      return htmlResponse(page('금액 확인', html`${summary(c)}${totals}${consent}
<form method="post" action="/checkout/${c.id}/test-pay" class="wide"><button>시험 결제하기</button></form>`, { test: true }))
    }
    // Card fields are Stripe's own, inside this page. We never see the card number.
    const config = JSON.stringify({ key: req.config.stripePublishableKey, secret: started.payment.clientSecret, returnUrl: `${req.config.publicUrl}/checkout/${c.id}/done` }).replace(/</g, '\\u003c')
    return htmlResponse(page('결제', html`${summary(c)}${totals}<section><form id="pay" class="wide"><div id="card"></div><p id="error" role="alert"></p>${consent}<button>${dollars(started.total)} 결제하기</button></form></section>`, {
      script: stripeScript(config, 'confirmPayment'),
    }))
  }],
  ['POST', /^\/checkout\/([\w-]+)\/test-trial$/, async (req) => {
    if (!test(req)) throw new AppError('not_found', '없는 주소예요', 404)
    const c = await checkoutOr404(req)
    if (!c.setup_id) return redirect(`/checkout/${c.id}`)
    await completeTrial(req.ctx, c.id, c.setup_id)
    return redirect(`/checkout/${c.id}/done`)
  }],
  ['GET', /^\/checkout\/([\w-]+)\/trial-done$/, async (req) => {
    await completeTrial(req.ctx, req.params[0], req.url.searchParams.get('setup_intent') ?? '')
    return redirect(`/checkout/${req.params[0]}/done`)
  }],
  ['GET', /^\/checkout\/([\w-]+)\/files\/([\w-]+)$/, async (req) => {
    const order = await paidOrder(req, await checkoutOr404(req))
    const file = await fileForPrice(req.ctx.db, order.price_id, req.params[1])
    if (!file) throw new AppError('not_found', '파일을 찾지 못했어요', 404)
    return download(file.name, file.data)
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
    const trial = await one(req.ctx.db, 'select * from subscriptions where checkout_id = $1 and trial_ends_at is not null', [c.id])
    if (trial) return htmlResponse(page('무료 체험이 시작됐어요', html`<section><p>${c.product_name}</p>
<p class="sub">${trial.trial_ends_at.toISOString().slice(0, 10)}에 첫 결제가 돼요.</p><p>라이선스 키 <code>${trial.license_key}</code></p></section>
${c.success_url ? html`<p><a href="${c.success_url}">판매자 페이지로 돌아가기</a></p>` : ''}`, { test: test(req) }))
    const order = await one(req.ctx.db, 'select * from orders where checkout_id = $1', [c.id])
    if (!order) return htmlResponse(page('결제 확인 중', html`<p>아직 확정되지 않았어요. 잠시 뒤 새로 고쳐 주세요.</p><p><a href="/checkout/${c.id}">결제창으로 돌아가기</a></p>`))
    return htmlResponse(page('결제가 끝났어요', html`<section><p>${c.product_name} · ${dollars(order.total_cents)}</p>
<p class="sub">주문 번호 ${order.id}</p><p>라이선스 키 <code>${order.license_key}</code></p>
${await paidOrder(req, c).then(async (o) => fileList(await filesForPrice(req.ctx.db, o.price_id), `/checkout/${c.id}/files`), () => '')}</section>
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
    const subs = await rows(req.ctx.db, `select s.*, pr.name, pr.id as product_id, p.amount_cents, p.interval from subscriptions s
      join prices p on p.id = s.price_id join products pr on pr.id = p.product_id where s.customer_id = $1 order by s.created_at desc limit 50`, [customer.id])
    const plans = await rows(req.ctx.db, `select id, product_id, amount_cents, interval from prices
      where active and interval is not null and product_id = any($1::uuid[]) order by amount_cents limit 200`, [subs.map((s) => s.product_id)])
    const base = `/portal/${req.params[0]}`
    const state: Record<string, [string, string]> = { trialing: ['무료 체험 중', 'ok'], active: ['구독 중', 'ok'], past_due: ['결제 실패', 'bad'], paused: ['일시정지', 'warn'], cancelled: ['해지 예정', 'warn'], expired: ['끝남', ''] }
    const press = (id: string, what: string, label: string, quiet = '') => html`<form method="post" action="${base}/subscriptions/${id}/${what}"><button class="${quiet}">${label}</button></form>`
    const cards = []
    for (const s of subs) {
      const live = ['trialing', 'active', 'past_due', 'paused'].includes(s.status)
      const others = plans.filter((p) => p.product_id === s.product_id && p.id !== s.price_id)
      const next = plans.find((p) => p.id === s.pending_price_id)
      const files = s.status !== 'expired' && s.current_period_end > req.ctx.now()
        ? await filesForPrice(req.ctx.db, s.price_id) : []
      cards.push(html`<li><div class="row"><h3>${s.name}</h3><span class="tag ${state[s.status][1]}">${state[s.status][0]}</span></div>
<p class="price">${priceLabel(s)}</p>
${s.status === 'expired' ? '' : html`<p class="sub">${s.status === 'cancelled' || s.status === 'paused' ? '이용 종료일' : '다음 결제일'} ${s.current_period_end.toISOString().slice(0, 10)}</p>`}
${next ? html`<p class="notice">다음 결제부터 ${priceLabel(next)}</p>` : ''}
<p>라이선스 키 <code>${s.license_key}</code></p>
${fileList(files, `${base}/subscriptions/${s.id}/files`)}
<div class="row">${s.status === 'cancelled' ? press(s.id, 'resume', '계속 구독하기') : ''}
${s.status === 'paused' ? press(s.id, 'unpause', '다시 시작하기') : ''}
${s.status === 'active' ? press(s.id, 'pause', '일시정지하기', 'quiet') : ''}
${live ? press(s.id, 'cancel', '구독 해지하기', 'quiet') : ''}
${s.status === 'expired' ? '' : html`<a class="btn quiet" href="${base}/subscriptions/${s.id}/card">카드 바꾸기</a>`}</div>
${others.length && (s.status === 'active' || s.status === 'trialing') ? html`<form method="post" action="${base}/subscriptions/${s.id}/plan"><label>요금제 바꾸기<select name="price">${others.map((p) => html`<option value="${p.id}">${priceLabel(p)}</option>`)}${next ? html`<option value="${s.price_id}">지금 요금제 유지</option>` : ''}</select></label><button class="quiet">다음 결제부터 적용하기</button></form>` : ''}</li>`)
    }
    const receipts = []
    for (const o of orders) {
      const files = ['paid', 'partially_refunded'].includes(o.status) && !o.subscription_id ? await filesForPrice(req.ctx.db, o.price_id) : []
      receipts.push(html`<li><div class="row"><span>${o.created_at.toISOString().slice(0, 10)}</span><span class="price">${dollars(o.total_cents)}</span></div>
${o.refunded_cents ? html`<p class="sub">환불 ${dollars(o.refunded_cents)}</p>` : ''}<p class="sub">라이선스 키 <code>${o.license_key}</code></p>
${fileList(files, `${base}/orders/${o.id}/files`)}<p><a href="${base}/orders/${o.id}">영수증 보기</a></p></li>`)
    }
    return htmlResponse(page(`${customer.seller_name} 주문`, html`
<h2>구독</h2>${cards.length ? html`<ul>${cards}</ul>` : html`<p class="sub">구독이 없어요.</p>`}
<h2>결제 내역</h2><ul>${receipts}</ul>`))
  }],
  ['GET', /^\/portal\/([\w-]+)\/(orders|subscriptions)\/([\w-]+)\/files\/([\w-]+)$/, async (req) => {
    const customer = await portalCustomer(req)
    const [, kind, id, fileId] = req.params
    const owned = await one(req.ctx.db, kind === 'orders'
      ? `select price_id from orders where id::text = $1 and customer_id = $2 and subscription_id is null and status in ('paid','partially_refunded') and $3::timestamptz is not null`
      : `select price_id from subscriptions where id::text = $1 and customer_id = $2 and status <> 'expired' and current_period_end > $3`,
    [id, customer.id, req.ctx.now()])
    const file = owned && await fileForPrice(req.ctx.db, owned.price_id, fileId)
    if (!file) throw new AppError('not_found', '파일을 찾지 못했어요', 404)
    return download(file.name, file.data)
  }],
  ['POST', /^\/portal\/([\w-]+)\/subscriptions\/([\w-]+)\/(cancel|resume|pause|unpause|plan)$/, async (req) => {
    const customer = await portalCustomer(req)
    const [, id, what] = req.params
    const mine = { customerId: customer.id }
    if (what === 'plan') await changePlan(req.ctx, id, mine, form(req).price ?? '')
    else if (what === 'pause' || what === 'unpause') await setPaused(req.ctx, id, mine, what === 'pause')
    else await setCancelled(req.ctx, id, mine, what === 'cancel')
    return redirect(`/portal/${req.params[0]}`)
  }],
]
