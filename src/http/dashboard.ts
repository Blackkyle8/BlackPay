import * as accounts from '../core/accounts.ts'
import * as offers from '../core/offers.ts'
import { balance } from '../core/ledger.ts'
import { changePassword, checkSecondFactor, newRecoveryCodes, sendVerification } from '../core/recovery.ts'
import { queueMail } from '../core/mail.ts'
import { decidePayout } from '../core/payouts.ts'
import { checkTotp, enableTotp, newTotpSecret, open, seal } from '../core/security.ts'
import { refund } from '../core/refunds.ts'
import { setCancelled } from '../core/subscriptions.ts'
import { one, rows } from '../db.ts'
import { AppError, dollars, secret, sha256 } from '../util.ts'
import { html, Html, page } from './html.ts'
import { form, htmlResponse, limit, redirect, type Request, type Route } from './kit.ts'
import { action, csrf, day, seller, signedIn, view, type Me } from './shared.ts'

const cookie = (req: Request, token: string, age: number) =>
  `session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${req.config.publicUrl.startsWith('https') ? '; Secure' : ''}`

const credentials = (title: string, to: string, other: Html) => page(title, html`<section><form method="post" class="wide" action="${to}">
<label for="email">메일</label><input id="email" name="email" type="email" required autocomplete="email">
<label for="password">비밀번호 (10자 이상)</label><input id="password" name="password" type="password" required minlength="10">
${to === '/login' ? html`<label for="code">인증 번호나 복구 코드 (2차 인증을 켠 경우)</label><input id="code" name="code" autocomplete="one-time-code">` : ''}
<button>${title}</button></form></section><p>${other}</p>${to === '/login' ? html`<p><a href="/forgot">비밀번호를 잊었어요</a></p>` : ''}`)

const priceFields = html`<label>가격 (USD)<input name="amount" type="number" min="1" step="0.01" required></label>
<label>결제 주기<select name="interval"><option value="">한 번</option><option value="month">매달</option><option value="year">매년</option></select></label>
<label>무료 체험 일수 (구독만, 선택)<input name="trial" type="number" min="0" max="90"></label>`
const price = (input: Record<string, string>) =>
  ({ amountCents: Math.round(Number(input.amount) * 100), interval: input.interval, trialDays: Number(input.trial) || 0 })

export const dashboardRoutes: Route[] = [
  ['GET', /^\/signup$/, async () => htmlResponse(credentials('가입하기', '/signup', html`<a href="/login">로그인</a>`))],
  ['GET', /^\/login$/, async () => htmlResponse(credentials('로그인하기', '/login', html`<a href="/signup">가입하기</a>`))],
  ['POST', /^\/(signup|login)$/, async (req) => {
    limit(`auth:${req.ip}`)
    const { email = '', password = '', code = '' } = form(req)
    limit(`auth-mail:${email.trim().toLowerCase()}`)
    const signingUp = req.params[0] === 'signup'
    const userId = await (signingUp ? accounts.signUp : accounts.signIn)(req.ctx.db, email, password)
    if (signingUp) await sendVerification(req.ctx.db, userId, req.config.publicUrl)
    const user = (await one(req.ctx.db, 'select totp_enabled from users where id = $1', [userId]))!
    if (user.totp_enabled) await checkSecondFactor(req.ctx.db, userId, code)
    return redirect('/dashboard', cookie(req, await accounts.openSession(req.ctx.db, userId), 14 * 86_400))
  }],
  ['POST', /^\/logout$/, signedIn(async (req) => {
    await req.ctx.db.query('delete from sessions where token_hash = $1', [sha256(req.cookies.session)])
    return redirect('/login', cookie(req, '', 0))
  })],
  ['GET', /^\/dashboard$/, signedIn(async (req, me) => {
    if (!me.email_verified) {
      return view(req, me, '메일을 확인해 주세요', html`<p>${me.email}로 보낸 링크를 눌러 주세요.</p>${action(me, '/dashboard/verify', '다시 보내기')}`)
    }
    if (!me.seller_id || me.seller_status === 'rejected') {
      return view(req, me, '판매자 심사 요청', html`${me.status_reason ? html`<p>거절 사유: ${me.status_reason}</p>` : ''}
<form method="post" action="/dashboard/apply">${csrf(me)}<label for="name">상호</label><input id="name" name="name" required>
<label for="website">웹사이트</label><input id="website" name="website" type="url" required placeholder="https://">
<label for="description">무엇을 파나요</label><textarea id="description" name="description" required></textarea>
<p class="sub">SaaS, 다운로드, 라이선스 상품만 받아요. <a href="/prohibited">팔 수 없는 상품</a></p><button>심사 요청하기</button></form>`)
    }
    if (me.seller_status === 'pending') return view(req, me, '심사 중', html`<p>사이트와 상품을 사람이 확인하고 있어요.</p>`)
    if (me.seller_status === 'suspended') return view(req, me, '판매가 정지됐어요', html`<p>${me.status_reason ?? '문의해 주세요.'}</p>`)
    const b = await balance(req.ctx.db, me.seller_id, req.ctx.now())
    const month = (await one(req.ctx.db, `select count(*) as n, coalesce(sum(total_cents - refunded_cents),0) as total from orders
      where seller_id = $1 and created_at >= date_trunc('month', $2::timestamptz)`, [me.seller_id, req.ctx.now()]))!
    const subs = (await one(req.ctx.db, `select count(*) filter (where status = 'active') as active, count(*) filter (where status = 'trialing') as trialing
      from subscriptions where seller_id = $1`, [me.seller_id]))!
    const recent = await rows(req.ctx.db, `select o.total_cents, o.created_at, c.email from orders o join customers c on c.id = o.customer_id
      where o.seller_id = $1 order by o.created_at desc limit 5`, [me.seller_id])
    const stat = (label: string, value: string) => html`<section class="stat"><p class="sub">${label}</p><strong>${value}</strong></section>`
    return view(req, me, me.seller_name, html`<div class="grid">${stat('이번 달 판매', dollars(Number(month.total)))}${stat('지급 가능', dollars(b.available))}
${stat('구독 중', `${subs.active}명`)}${stat('무료 체험 중', `${subs.trialing}명`)}</div>
<p class="sub">보류 중 ${dollars(b.held)} · 적립금 ${dollars(b.reserve)} · 이번 달 주문 ${month.n}건</p>
<h2>최근 주문</h2>${recent.length ? html`<ul>${recent.map((o) => html`<li><div class="row"><span>${o.email}<br><span class="sub">${day(o.created_at)}</span></span><span class="price">${dollars(o.total_cents)}</span></div></li>`)}</ul>`
      : html`<section><p>아직 주문이 없어요.</p><a class="btn" href="/dashboard/products">상품 만들기</a></section>`}`)
  })],
  ['POST', /^\/dashboard\/verify$/, signedIn(async (req, me) => {
    limit(`verify:${me.user_id}`, 3, 3_600_000)
    await sendVerification(req.ctx.db, me.user_id, req.config.publicUrl)
    return redirect('/dashboard')
  })],
  ['POST', /^\/dashboard\/apply$/, signedIn(async (req, me, input) => {
    if (!me.email_verified) throw new AppError('unverified', '메일 주소를 먼저 확인해 주세요', 403)
    await accounts.applySeller(req.ctx.db, me.user_id, { name: input.name ?? '', website: input.website ?? '', description: input.description ?? '' })
    return redirect('/dashboard')
  })],
  ['GET', /^\/dashboard\/security$/, signedIn(async (req, me) => securityPage(req, me, html``))],
  ['POST', /^\/dashboard\/security$/, signedIn(async (req, me, input) => {
    limit(`totp:${me.user_id}`)
    if (me.totp_enabled) throw new AppError('exists', '이미 켜져 있어요', 409)
    if (!me.email_verified) throw new AppError('unverified', '메일 주소를 먼저 확인해 주세요', 403)
    await accounts.signIn(req.ctx.db, me.email, input.password ?? '')
    await enableTotp(req.ctx.db, me.user_id, sha256(req.cookies.session), input.code ?? '')
    await queueMail(req.ctx.db, me.email, '[BlackPay] 2차 인증이 켜졌어요', '직접 켜지 않았다면 바로 알려 주세요.\n')
    return securityPage(req, { ...me, totp_enabled: true }, codesNotice(await newRecoveryCodes(req.ctx.db, me.user_id)))
  })],
  ['POST', /^\/dashboard\/security\/codes$/, signedIn(async (req, me, input) => {
    limit(`totp:${me.user_id}`)
    await checkTotp(req.ctx.db, me.user_id, input.code ?? '')
    return securityPage(req, me, codesNotice(await newRecoveryCodes(req.ctx.db, me.user_id)))
  })],
  ['POST', /^\/dashboard\/security\/password$/, signedIn(async (req, me, input) => {
    limit(`password:${me.user_id}`)
    await changePassword(req.ctx.db, me.user_id, input.current ?? '', input.next ?? '', req.cookies.session)
    return securityPage(req, me, html`<p role="status">비밀번호를 바꿨어요. 다른 기기는 로그아웃됐어요.</p>`)
  })],
  ['POST', /^\/dashboard\/payouts\/account$/, seller(async (req, me, input) => {
    if (!me.totp_enabled) throw new AppError('totp_required', '정산 계좌를 바꾸려면 2차 인증을 먼저 켜 주세요', 403)
    limit(`totp:${me.user_id}`)
    await checkTotp(req.ctx.db, me.user_id, input.code ?? '')
    const account = { holder: input.holder?.trim(), bank: input.bank?.trim(), number: input.number?.trim() }
    if (!account.holder || !account.bank || !account.number) throw new AppError('missing', '예금주, 은행, 계좌번호를 모두 적어 주세요')
    await req.ctx.db.query('update sellers set payout_account = $2, payout_account_changed_at = $3 where id = $1',
      [me.seller_id, seal(JSON.stringify(account), req.config.payoutKey), req.ctx.now()])
    // Not cancelled here: the money for a waiting payout may already be on its way.
    await req.ctx.db.query(`update payouts set account_changed = true where seller_id = $1 and status = 'pending'`, [me.seller_id])
    await req.ctx.db.query(`insert into audit_log (actor, action, target) values ($1,'payout_account_changed',$2)`, [me.user_id, me.seller_id])
    await queueMail(req.ctx.db, me.email, '[BlackPay] 정산 계좌가 바뀌었어요', '직접 바꾸지 않았다면 바로 알려 주세요. 3일 동안은 새 계좌로 정산하지 않아요.\n')
    return redirect('/dashboard/payouts')
  })],
  ['GET', /^\/dashboard\/products$/, seller(async (req, me) => {
    const byProduct: Record<string, Record<string, any>[]> = {}
    for (const p of await accounts.listProducts(req.ctx.db, me.seller_id)) (byProduct[p.id] ??= []).push(p)
    const products = Object.values(byProduct)
    return view(req, me, '상품', html`${products.length ? html`<div class="grid">${products.map((prices) => html`<section><h3>${prices[0].name}</h3>
${prices.map((p) => html`<p><span class="price">${offers.priceLabel(p)}</span></p><p class="sub">price_id <code>${p.price_id}</code></p>`)}
<a class="btn quiet" href="/dashboard/products/${prices[0].id}">파일과 가격 관리</a></section>`)}</div>` : html`<p class="sub">아직 상품이 없어요. 첫 상품을 만들어 보세요.</p>`}
<h2>새 상품</h2><section><form method="post">${csrf(me)}<label for="name">이름</label><input id="name" name="name" required>
<label for="description">설명</label><textarea id="description" name="description" maxlength="1000"></textarea>
${priceFields}<button>상품 만들기</button></form></section>`)
  })],
  ['POST', /^\/dashboard\/products$/, seller(async (req, me, input) => {
    await accounts.createProduct(req.ctx.db, me.seller_id, { name: input.name ?? '', description: input.description, ...price(input) })
    return redirect('/dashboard/products')
  })],
  ['GET', /^\/dashboard\/products\/([\w-]+)$/, seller(async (req, me) => {
    const db = req.ctx.db
    const product = await one(db, 'select * from products where id::text = $1 and seller_id = $2', [req.params[0], me.seller_id])
    if (!product) throw new AppError('not_found', '상품을 찾지 못했어요', 404)
    const prices = await rows(db, 'select * from prices where product_id = $1 and active order by amount_cents limit 10', [product.id])
    const files = await rows(db, 'select id, name, size from product_files where product_id = $1 order by created_at limit 10', [product.id])
    const base = `/dashboard/products/${product.id}`
    return view(req, me, product.name, html`<h2>가격</h2><ul>${prices.map((p) => html`<li><div class="row"><span class="price">${offers.priceLabel(p)}</span>
${prices.length > 1 ? action(me, `${base}/prices/${p.id}/remove`, '판매 그만하기') : ''}</div><p class="sub">price_id <code>${p.id}</code></p></li>`)}</ul>
<section><form method="post" action="${base}/prices">${csrf(me)}${priceFields}<button>가격 더하기</button></form></section>
<p class="sub">같은 상품의 구독 가격끼리는 구매자가 요금제를 바꿀 수 있어요.</p>
<h2>내려받기 파일</h2>${files.length ? html`<ul>${files.map((f) => html`<li><div class="row"><span>${f.name}</span><span class="sub">${Math.ceil(f.size / 1024)}KB</span>
${action(me, `${base}/files/${f.id}/remove`, '지우기')}</div></li>`)}</ul>` : html`<p class="sub">파일을 올리면 결제한 사람이 내려받을 수 있어요.</p>`}
<section><form method="post" action="${base}/files" enctype="multipart/form-data">${csrf(me)}<label for="file">파일 (10MB까지, 상품당 5개)</label>
<input id="file" name="file" type="file" required><button>파일 올리기</button></form></section>`)
  })],
  ['POST', /^\/dashboard\/products\/([\w-]+)\/prices$/, seller(async (req, me, input) => {
    await accounts.addPrice(req.ctx.db, me.seller_id, req.params[0], price(input))
    return redirect(`/dashboard/products/${req.params[0]}`)
  })],
  ['POST', /^\/dashboard\/products\/([\w-]+)\/prices\/([\w-]+)\/remove$/, seller(async (req, me) => {
    // Stops new sales; subscriptions already on it keep paying it.
    await req.ctx.db.query(`update prices p set active = false from products pr where pr.id = p.product_id and pr.seller_id = $3
      and pr.id::text = $1 and p.id::text = $2 and (select count(*) from prices where product_id = pr.id and active) > 1`,
      [req.params[0], req.params[1], me.seller_id])
    return redirect(`/dashboard/products/${req.params[0]}`)
  })],
  ['POST', /^\/dashboard\/products\/([\w-]+)\/files$/, seller(async (req, me) => {
    if (!req.file) throw new AppError('missing', '파일을 골라 주세요')
    await offers.addFile(req.ctx.db, me.seller_id, req.params[0], req.file)
    return redirect(`/dashboard/products/${req.params[0]}`)
  })],
  ['POST', /^\/dashboard\/products\/([\w-]+)\/files\/([\w-]+)\/remove$/, seller(async (req, me) => {
    await req.ctx.db.query(`delete from product_files f using products p where p.id = f.product_id and p.seller_id = $3
      and p.id::text = $1 and f.id::text = $2`, [req.params[0], req.params[1], me.seller_id])
    return redirect(`/dashboard/products/${req.params[0]}`)
  })],
  ['GET', /^\/dashboard\/discounts$/, seller(async (req, me) => {
    const found = await rows(req.ctx.db, 'select * from discounts where seller_id = $1 order by created_at desc limit 100', [me.seller_id])
    return view(req, me, '할인 코드', html`${found.length ? html`<ul>${found.map((d) => html`<li><div class="row"><h3>${d.code}</h3><span class="tag ${d.active ? 'ok' : ''}">${d.active ? '사용 중' : '꺼짐'}</span></div>
<p class="sub">${d.percent ? `${d.percent}% 할인` : `${dollars(d.amount_cents)} 할인`} · ${d.forever ? '구독은 계속 적용' : '첫 결제만'} · ${d.uses}번 사용${d.max_uses ? ` / ${d.max_uses}번` : ''}${d.expires_at ? ` · ${day(d.expires_at)}까지` : ''}</p>
${d.active ? action(me, `/dashboard/discounts/${d.id}/off`, '끄기') : ''}</li>`)}</ul>` : html`<p class="sub">아직 할인 코드가 없어요.</p>`}
<h2>새 할인 코드</h2><section><form method="post">${csrf(me)}<label for="code">코드</label><input id="code" name="code" required maxlength="30" placeholder="WELCOME10">
<label for="percent">비율 할인 (%)</label><input id="percent" name="percent" type="number" min="1" max="90">
<label for="amount">또는 금액 할인 (USD)</label><input id="amount" name="amount" type="number" min="0.01" step="0.01">
<label for="max">사용 횟수 제한 (선택)</label><input id="max" name="max" type="number" min="1">
<label for="expires">만료일 (선택)</label><input id="expires" name="expires" type="date">
<label class="check"><input type="checkbox" name="forever" value="yes">구독은 매번 할인</label><button>코드 만들기</button></form></section>`)
  })],
  ['POST', /^\/dashboard\/discounts$/, seller(async (req, me, input) => {
    await offers.createDiscount(req.ctx.db, me.seller_id, { code: input.code ?? '', percent: Number(input.percent) || undefined,
      amountCents: Math.round(Number(input.amount) * 100) || undefined, forever: input.forever === 'yes', maxUses: Number(input.max) || undefined, expires: input.expires })
    return redirect('/dashboard/discounts')
  })],
  ['POST', /^\/dashboard\/discounts\/([\w-]+)\/off$/, seller(async (req, me) => {
    await req.ctx.db.query('update discounts set active = false where id::text = $1 and seller_id = $2', [req.params[0], me.seller_id])
    return redirect('/dashboard/discounts')
  })],
  ['GET', /^\/dashboard\/affiliates$/, seller(async (req, me) => {
    const found = await offers.affiliateReport(req.ctx.db, me.seller_id)
    const { slug, store_on: on } = (await one(req.ctx.db, 'select slug, store_on from sellers where id = $1', [me.seller_id]))!
    return view(req, me, '제휴', html`<p class="sub">제휴 링크로 들어온 판매를 세어 드려요. 수수료는 판매자가 직접 지급하고 여기에 기록해요.</p>
${on ? '' : html`<p class="notice">링크를 쓰려면 <a href="/dashboard/store">스토어</a>를 먼저 켜 주세요.</p>`}
${found.length ? html`<ul>${found.map((a) => html`<li><div class="row"><h3>${a.name}</h3><span class="tag ${a.active ? 'ok' : ''}">${a.percent}%</span></div>
<p class="sub">${a.email}</p>${on ? html`<p><code>${req.config.publicUrl}/s/${slug}?ref=${a.code}</code></p>` : ''}
<p>판매 ${a.sales}건 · 적립 ${dollars(Number(a.earned_cents))} · 지급 ${dollars(Number(a.paid_cents))} · <strong>남은 금액 ${dollars(Number(a.earned_cents) - Number(a.paid_cents))}</strong></p>
<form method="post" action="/dashboard/affiliates/${a.id}/paid">${csrf(me)}<label>지급한 금액 (USD)<input name="amount" type="number" min="0.01" step="0.01" required></label><button class="quiet">지급 기록하기</button></form>
${a.active ? action(me, `/dashboard/affiliates/${a.id}/off`, '링크 끄기') : ''}</li>`)}</ul>` : html`<p class="sub">아직 제휴 파트너가 없어요.</p>`}
<h2>새 파트너</h2><section><form method="post">${csrf(me)}<label for="name">이름</label><input id="name" name="name" required>
<label for="email">메일</label><input id="email" name="email" type="email" required>
<label for="percent">수수료 (%)</label><input id="percent" name="percent" type="number" min="1" max="80" required><button>링크 만들기</button></form></section>`)
  })],
  ['POST', /^\/dashboard\/affiliates$/, seller(async (req, me, input) => {
    await offers.createAffiliate(req.ctx.db, me.seller_id, { name: input.name ?? '', email: input.email ?? '', percent: Number(input.percent) })
    return redirect('/dashboard/affiliates')
  })],
  ['POST', /^\/dashboard\/affiliates\/([\w-]+)\/(paid|off)$/, seller(async (req, me, input) => {
    if (req.params[1] === 'paid') await offers.payAffiliate(req.ctx.db, me.seller_id, req.params[0], Math.round(Number(input.amount) * 100))
    else await req.ctx.db.query('update affiliates set active = false where id::text = $1 and seller_id = $2', [req.params[0], me.seller_id])
    return redirect('/dashboard/affiliates')
  })],
  ['GET', /^\/dashboard\/emails$/, seller(async (req, me) => {
    const count = await offers.consented(req.ctx.db, me.seller_id)
    const sent = await rows(req.ctx.db, 'select * from broadcasts where seller_id = $1 order by created_at desc limit 30', [me.seller_id])
    return view(req, me, '소식 메일', html`<section class="stat"><p class="sub">받겠다고 한 구매자</p><strong>${count}명</strong></section>
<section><form method="post">${csrf(me)}<label for="subject">제목</label><input id="subject" name="subject" required maxlength="150">
<label for="body">내용</label><textarea id="body" name="body" required maxlength="5000"></textarea>
<p class="sub">제목 앞에 (광고)가 붙고, 아래에 수신 거부 링크가 들어가요. 하루에 한 번, 500명까지 보내요.</p><button>보내기</button></form></section>
<ul>${sent.map((b) => html`<li>${day(b.created_at)} · ${b.subject} <span class="sub">${b.recipients}명</span></li>`)}</ul>`)
  })],
  ['POST', /^\/dashboard\/emails$/, seller(async (req, me, input) => {
    await offers.broadcast(req.ctx.db, me.seller_id, { subject: input.subject ?? '', body: input.body ?? '' }, req.config.publicUrl, req.ctx.now())
    return redirect('/dashboard/emails')
  })],
  ['GET', /^\/dashboard\/store$/, seller(async (req, me) => {
    const s = (await one(req.ctx.db, 'select slug, store_on, store_intro from sellers where id = $1', [me.seller_id]))!
    return view(req, me, '스토어', html`${s.store_on && s.slug ? html`<section><p>스토어가 열려 있어요.</p><p><a href="/s/${s.slug}"><code>${req.config.publicUrl}/s/${s.slug}</code></a></p></section>` : ''}
<section><form method="post">${csrf(me)}<label for="slug">스토어 주소 (영문)</label><input id="slug" name="slug" required value="${s.slug ?? ''}" placeholder="my-store">
<label for="intro">소개</label><textarea id="intro" name="intro" maxlength="500">${s.store_intro}</textarea>
<label class="check"><input type="checkbox" name="on" value="yes"${s.store_on ? new Html(' checked') : ''}>스토어 열기</label><button>저장하기</button></form></section>`)
  })],
  ['POST', /^\/dashboard\/store$/, seller(async (req, me, input) => {
    await offers.saveStore(req.ctx.db, me.seller_id, { slug: input.slug ?? '', intro: input.intro ?? '', on: input.on === 'yes' })
    return redirect('/dashboard/store')
  })],
  ['GET', /^\/dashboard\/orders$/, seller(async (req, me) => {
    const orders = await rows(req.ctx.db, `select o.*, c.email from orders o join customers c on c.id = o.customer_id
      where o.seller_id = $1 order by o.created_at desc limit 50`, [me.seller_id])
    return view(req, me, '주문', orders.length ? html`<ul>${orders.map((o) => html`<li>${day(o.created_at)} · ${o.email} · <strong>${dollars(o.total_cents)}</strong>
<p class="sub">수수료 ${dollars(o.fee_cents)} · 세금 ${dollars(o.tax_cents)}${o.refunded_cents ? ` · 환불 ${dollars(o.refunded_cents)}` : ''}${o.status === 'disputed' ? ' · 분쟁 중' : ''}</p>
${['paid', 'partially_refunded'].includes(o.status) ? action(me, `/dashboard/orders/${o.id}/refund`, `${dollars(o.total_cents - o.refunded_cents)} 환불하기`, html`<input type="hidden" name="key" value="${secret('rf')}">`) : ''}</li>`)}</ul>` : html`<p>아직 주문이 없어요. 상품을 만들고 API 로 결제창을 열면 여기에 보여요.</p>`)
  })],
  ['POST', /^\/dashboard\/orders\/([\w-]+)\/refund$/, seller(async (req, me, input) => {
    await refund(req.ctx, req.params[0], { key: input.key, sellerId: me.seller_id })
    return redirect('/dashboard/orders')
  })],
  ['GET', /^\/dashboard\/subscriptions$/, seller(async (req, me) => {
    const subs = await rows(req.ctx.db, `select s.*, c.email from subscriptions s join customers c on c.id = s.customer_id
      where s.seller_id = $1 order by s.created_at desc limit 50`, [me.seller_id])
    const names: Record<string, string> = { trialing: '무료 체험 중', active: '구독 중', past_due: '결제 실패', paused: '일시정지', cancelled: '해지 예정', expired: '끝남' }
    return view(req, me, '구독', subs.length ? html`<ul>${subs.map((s) => html`<li>${s.email} · ${names[s.status]}<p class="sub">기간 끝 ${day(s.current_period_end)}</p>
${['trialing', 'active', 'past_due', 'paused'].includes(s.status) ? action(me, `/dashboard/subscriptions/${s.id}/cancel`, '해지하기') : ''}</li>`)}</ul>` : html`<p>아직 구독이 없어요.</p>`)
  })],
  ['POST', /^\/dashboard\/subscriptions\/([\w-]+)\/cancel$/, seller(async (req, me) => {
    await setCancelled(req.ctx, req.params[0], { sellerId: me.seller_id }, true)
    return redirect('/dashboard/subscriptions')
  })],
  ['GET', /^\/dashboard\/payouts$/, seller(async (req, me) => {
    const payouts = await rows(req.ctx.db, 'select * from payouts where seller_id = $1 order by created_at desc limit 50', [me.seller_id])
    const names: Record<string, string> = { pending: '보내는 중', paid: '지급 완료', failed: '지급 실패' }
    const { payout_account: saved } = (await one(req.ctx.db, 'select payout_account from sellers where id = $1', [me.seller_id]))!
    const account = saved ? JSON.parse(open(saved, req.config.payoutKey)) : undefined
    return view(req, me, '정산', html`<p class="sub">매달 14일과 28일에 $50 이상이면 정산해요.</p>
<section><p>${account ? html`${account.bank} · ${account.holder} · 끝자리 ${account.number.slice(-4)}` : '정산 계좌를 등록해야 정산해요.'}</p></section>
${me.totp_enabled ? html`<form method="post" action="/dashboard/payouts/account">${csrf(me)}<label for="holder">예금주</label><input id="holder" name="holder" required>
<label for="bank">은행</label><input id="bank" name="bank" required><label for="number">계좌번호</label><input id="number" name="number" required>
<label for="code">인증 번호</label><input id="code" name="code" inputmode="numeric" required><button>계좌 저장하기</button></form>`
      : html`<p><a href="/dashboard/security">2차 인증을 켜면 계좌를 등록할 수 있어요</a></p>`}
<ul>${payouts.map((p) => html`<li>${day(p.created_at)} · ${dollars(p.amount_cents)} · ${names[p.status]}<p class="sub">${p.reference}</p></li>`)}</ul>`)
  })],
  ['GET', /^\/dashboard\/developers$/, seller(async (req, me) => developers(req, me, html``))],
  ['POST', /^\/dashboard\/developers\/key$/, seller(async (req, me, input) => {
    const key = await accounts.createApiKey(req.ctx.db, me.seller_id, input.name ?? '')
    return developers(req, me, html`<section><p>지금 한 번만 보여 드려요.</p><code>${key}</code></section>`)
  })],
  ['POST', /^\/dashboard\/developers\/key\/([\w-]+)\/revoke$/, seller(async (req, me) => {
    await req.ctx.db.query('update api_keys set revoked_at = now() where id::text = $1 and seller_id = $2', [req.params[0], me.seller_id])
    return redirect('/dashboard/developers')
  })],
  ['POST', /^\/dashboard\/developers\/webhook$/, seller(async (req, me, input) => {
    const signing = await accounts.addEndpoint(req.ctx.db, me.seller_id, input.url ?? '')
    return developers(req, me, html`<section><p>서명 비밀값이에요. 지금 한 번만 보여 드려요.</p><code>${signing}</code></section>`)
  })],
  ['POST', /^\/dashboard\/developers\/delivery\/([\w-]+)$/, seller(async (req, me) => {
    await req.ctx.db.query(`update webhook_deliveries d set next_attempt_at = now(), delivered_at = null, attempts = 0
      from webhook_endpoints e where e.id = d.endpoint_id and d.id::text = $1 and e.seller_id = $2`, [req.params[0], me.seller_id])
    return redirect('/dashboard/developers')
  })],
]

async function developers(req: Request, me: Me, notice: Html) {
  const db = req.ctx.db
  const keys = await rows(db, 'select * from api_keys where seller_id = $1 and revoked_at is null order by created_at desc limit 20', [me.seller_id])
  const deliveries = await rows(db, `select d.* from webhook_deliveries d join webhook_endpoints e on e.id = d.endpoint_id
    where e.seller_id = $1 order by d.created_at desc limit 30`, [me.seller_id])
  const endpoint = await one(db, `select string_agg(url, ', ') as urls from webhook_endpoints where seller_id = $1 and active`, [me.seller_id])
  return view(req, me, '개발', html`${notice}<h2>API 키</h2><ul>${keys.map((k) => html`<li>${k.name} <code>${k.prefix}…</code>${action(me, `/dashboard/developers/key/${k.id}/revoke`, '폐기하기')}</li>`)}</ul>
${action(me, '/dashboard/developers/key', 'API 키 만들기', html`<label>이름<input name="name"></label>`)}
<h2>웹훅</h2><p class="sub">${endpoint?.urls ?? '등록한 주소가 없어요.'}</p>
${action(me, '/dashboard/developers/webhook', '웹훅 추가하기', html`<label>https 주소<input name="url" type="url" required></label>`)}
<h2>전송 기록</h2><ul>${deliveries.map((d) => html`<li>${d.event} · ${d.delivered_at ? '전달됨' : `응답 ${d.last_status ?? '대기'}`}${action(me, `/dashboard/developers/delivery/${d.id}`, '다시 보내기')}</li>`)}</ul>`)
}

const codesNotice = (codes: string[]) => html`<section><p><strong>복구 코드예요. 지금 한 번만 보여 드려요.</strong></p>
<p class="sub">인증 앱을 잃어버리면 하나씩 한 번만 쓸 수 있어요. 안전한 곳에 적어 두세요.</p>${codes.map((c) => html`<p><code>${c}</code></p>`)}</section>`

async function securityPage(req: Request, me: Me, notice: Html) {
  const password = html`<h2>비밀번호 바꾸기</h2><form method="post" action="/dashboard/security/password">${csrf(me)}
<label for="current">지금 비밀번호</label><input id="current" name="current" type="password" required autocomplete="current-password">
<label for="next">새 비밀번호 (10자 이상)</label><input id="next" name="next" type="password" required minlength="10" autocomplete="new-password"><button>바꾸기</button></form>`
  if (me.totp_enabled) {
    return view(req, me, '보안', html`${notice}<p>2차 인증이 켜져 있어요.</p>
<form method="post" action="/dashboard/security/codes">${csrf(me)}<label for="code">인증 번호</label><input id="code" name="code" inputmode="numeric" required><button>복구 코드 새로 받기</button></form>${password}`)
  }
  if (!me.email_verified) {
    return view(req, me, '보안', html`${notice}<p>2차 인증은 <a href="/dashboard">메일 주소를 확인한 뒤에</a> 켤 수 있어요.</p>${password}`)
  }
  const key: string = me.totp_pending ?? newTotpSecret()
  if (!me.totp_pending) await req.ctx.db.query('update sessions set totp_pending = $2 where token_hash = $1', [sha256(req.cookies.session), key])
  return view(req, me, '보안', html`${notice}<p>인증 앱에 아래 키를 직접 추가한 뒤, 보이는 6자리를 넣어 주세요.</p>
<section><code>${key}</code></section>
<p class="sub"><a href="otpauth://totp/BlackPay:${encodeURIComponent(me.email)}?secret=${key}&issuer=BlackPay">이 기기의 인증 앱으로 열기</a></p>
<form method="post">${csrf(me)}<label for="password">비밀번호</label><input id="password" name="password" type="password" required autocomplete="current-password">
<label for="code">인증 번호</label><input id="code" name="code" inputmode="numeric" required><button>2차 인증 켜기</button></form>${password}`)
}
