import { affiliateFor, priceLabel, storeBySlug, subscribe, unsubscribe } from '../core/offers.ts'
import { createCheckout } from '../core/sales.ts'
import { rows } from '../db.ts'
import { AppError } from '../util.ts'
import { html, page } from './html.ts'
import { form, htmlResponse, limit, redirect, type Request, type Route } from './kit.ts'

const test = (req: Request) => req.ctx.provider.name === 'fake'

async function storeOr404(req: Request) {
  const store = await storeBySlug(req.ctx.db, req.params[0])
  if (!store) throw new AppError('not_found', '없는 스토어예요', 404)
  return store
}

const landing = (req: Request) => page('결제와 정산을 한 번에', html`
<div class="hero"><h1>팔기만 하세요. 결제, 세금, 환불은 저희가 맡아요</h1>
<p class="sub">BlackPay가 판매자(Merchant of Record)가 되어 SaaS, 다운로드, 라이선스 상품을 대신 팔아요.</p>
<p><a class="btn" href="/signup">판매 시작하기</a> <a class="btn quiet" href="/login">로그인</a></p></div>
<div class="grid">
<section><h3>결제창과 구독</h3><p class="sub">한 번 결제, 월과 연 구독, 무료 체험, 할인 코드, 요금제 변경과 일시정지를 지원해요.</p></section>
<section><h3>상품 전달</h3><p class="sub">파일 내려받기와 라이선스 키를 결제 직후에 전해요.</p></section>
<section><h3>판매 늘리기</h3><p class="sub">스토어 페이지, 제휴 링크, 구매자 소식 메일을 바로 쓸 수 있어요.</p></section>
<section><h3>연동</h3><p class="sub">API와 서명된 웹훅으로 서비스에 붙여요.</p></section></div>
<h2>요금</h2><section><p class="big">7% + $0.50</p><p class="sub">결제 1건마다 받아요. 월 이용료는 없어요. 정산은 매달 14일과 28일, $50 이상일 때 해요.</p></section>`,
  { wide: true, test: test(req), top: html`<a href="/login">로그인</a><a href="/signup">가입하기</a>` })

export const storeRoutes: Route[] = [
  ['GET', /^\/$/, async (req) => htmlResponse(landing(req))],
  ['GET', /^\/s\/([a-z0-9-]+)$/, async (req) => {
    const store = await storeOr404(req)
    const ref = req.url.searchParams.get('ref') ?? ''
    const products = await rows(req.ctx.db, `select pr.id, pr.name, pr.description, p.id as price_id, p.amount_cents, p.interval, p.trial_days
      from products pr join prices p on p.product_id = pr.id and p.active where pr.seller_id = $1 and pr.active
      order by pr.created_at desc, p.amount_cents limit 200`, [store.id])
    const byProduct: Record<string, Record<string, any>[]> = {}
    for (const p of products) (byProduct[p.id] ??= []).push(p)
    const grouped = Object.values(byProduct)
    return htmlResponse(page(store.name, html`<div class="hero"><h1>${store.name}</h1><p class="sub">${store.store_intro}</p></div>
${grouped.length ? html`<div class="grid">${grouped.map((prices) => html`<section><h3>${prices[0].name}</h3><p class="sub">${prices[0].description}</p>
${prices.map((p) => html`<form method="post" action="/s/${store.slug}/buy/${p.price_id}" class="wide">
<input type="hidden" name="ref" value="${ref}"><p class="price">${priceLabel(p)}</p><button>${p.trial_days ? '무료로 시작하기' : '구매하기'}</button></form>`)}</section>`)}</div>`
      : html`<section><p>아직 판매 중인 상품이 없어요.</p></section>`}
<p class="sub">결제와 영수증은 판매자인 BlackPay가 처리해요.</p>`, { wide: true, test: test(req), brand: { name: store.name, href: `/s/${store.slug}` } }))
  }],
  ['POST', /^\/s\/([a-z0-9-]+)\/buy\/([\w-]+)$/, async (req) => {
    limit(`buy:${req.ip}`, 20)
    const store = await storeOr404(req)
    const ref = form(req).ref
    const affiliate = await affiliateFor(req.ctx.db, store.id, ref)
    const checkout = await createCheckout(req.ctx, store.id, { priceId: req.params[1], affiliate: affiliate ? ref : undefined })
    return redirect(`/checkout/${checkout.id}`)
  }],
  // Opening the link only asks: mail scanners open links too.
  ['GET', /^\/subscribe\/([\w-]+)$/, async () => htmlResponse(page('소식 메일 받기', html`<form method="post"><button>받겠다고 확인하기</button></form>`))],
  ['POST', /^\/subscribe\/([\w-]+)$/, async (req) => {
    await subscribe(req.ctx.db, req.params[0], req.ctx.now())
    return htmlResponse(page('확인했어요', html`<p>이 판매자의 소식 메일을 보내 드릴게요. 메일마다 있는 링크로 언제든 그만 받을 수 있어요.</p>`))
  }],
  ['GET', /^\/unsubscribe\/([\w-]+)$/, async () => htmlResponse(page('소식 메일 그만 받기', html`<form method="post"><button>수신 거부하기</button></form>`))],
  ['POST', /^\/unsubscribe\/([\w-]+)$/, async (req) => {
    await unsubscribe(req.ctx.db, req.params[0])
    return htmlResponse(page('수신을 거부했어요', html`<p>이 판매자의 소식 메일을 더는 보내지 않아요. 영수증 같은 거래 메일은 계속 가요.</p>`))
  }],
]
