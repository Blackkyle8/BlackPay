import { html, page, type Html } from './html.ts'
import { htmlResponse, type Route } from './kit.ts'

const draft = html`<p class="sub">법률 검토 전 초안이에요. 실제 판매에 쓰기 전에 확정해요.</p>`
const doc = (path: RegExp, title: string, body: Html): Route => ['GET', path, async () => htmlResponse(page(title, html`${draft}${body}`))]

export const legalRoutes: Route[] = [
  doc(/^\/terms$/, '구매자 약관', html`
<h2>누가 파나요</h2><p>BlackPay 가 판매자(Merchant of Record)로서 팔아요. 상품을 만들고 지원하는 곳은 상품에 적힌 공급자예요. 카드 명세에는 BlackPay 가 보여요.</p>
<h2>결제와 구독</h2><p>가격과 세금은 결제 전에 보여 드려요. 구독은 해지하기 전까지 같은 주기로 결제되고, 해지하면 낸 기간이 끝날 때까지 쓸 수 있어요.</p>
<h2>환불</h2><p>공급자의 환불 기준을 따르고, 법이 정한 권리는 그대로예요. 사기나 상품 미제공이면 BlackPay 가 직접 환불할 수 있어요.</p>
<h2>문의</h2><p>먼저 공급자에게, 해결이 안 되면 BlackPay 에 알려 주세요.</p>`),
  doc(/^\/seller-terms$/, '판매자 계약', html`
<h2>구조</h2><p>판매자는 BlackPay 에 상품을 재판매할 권한을 주고, BlackPay 가 구매자에게 팔아요.</p>
<h2>수수료와 정산</h2><p>결제 총액의 7% + $0.50 이에요. 정산은 매달 14일과 28일, $50 이상일 때 해요. 보류는 13일, 처음 90일은 30일이에요.</p>
<h2>적립금과 상한</h2><p>처음 90일 판매액은 10%를 180일 동안 보류하고, 월 판매액은 $10,000 까지예요.</p>
<h2>환불과 분쟁</h2><p>환불해도 수수료는 돌려드리지 않아요. 분쟁이 나면 금액과 $15 를 정산에서 빼요.</p>
<h2>책임</h2><p>판매자는 상품의 적법성과 권리를 보증하고, 그로 생긴 손해를 부담해요. BlackPay 는 위험이 보이면 판매를 멈추고 정산을 보류할 수 있어요.</p>`),
  doc(/^\/prohibited$/, '팔 수 없는 상품', html`<ul>
<li>성인물, 도박, 마약과 의약품, 건강 효능을 내세우는 상품</li><li>코인, 투자 권유, 수익 보장, 다단계</li>
<li>위조품, 저작권이나 상표를 침해한 것</li><li>해킹 도구, 감시 도구, 개인정보 판매</li>
<li>실물 상품, 용역 대금, 기부금</li><li>결제사가 금지한 업종</li></ul>`),
  doc(/^\/privacy$/, '개인정보 처리', html`<p>주문을 처리하려고 메일, 나라, 결제 기록을 저장해요. 카드 번호는 결제사가 받고 우리는 저장하지 않아요. 결제사는 Stripe(미국)예요. 세금 기록은 법이 정한 기간 동안 보관해요.</p>`),
]
