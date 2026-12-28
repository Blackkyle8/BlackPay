# Lemon Squeezy: 개발 연동 흐름과 이전(Stripe Managed Payments) 참고 노트

확인일: 2026-12-28. 우리 말로 다시 정리한 것이고 원문 문장은 옮기지 않았다(국가 코드, 이벤트 이름 같은 값은 그대로).
「미확인」은 읽은 자료에 답이 없거나 자료끼리 어긋나는 항목이다. 요금·국가 목록·기능은 바뀔 수 있으니 결정 전에 원문을 다시 연다.

목적: (1) 우리 MoR 제품 설계의 참고, (2) Lemon Squeezy(이하 LS)를 쓰는 우리 제품의 이전 계획.

## 0. 먼저 볼 결론

- LS 는 2027-03-31 에 거래 처리를 멈춘다. 구독 갱신 결제도 포함이고 연장은 없다.
- **한국에 사업장을 둔 사업자는 Managed Payments(이하 MP)를 쓸 수 없다.** 지원 사업장 국가 목록에 `KR` 이 없다.
- **미국(`US`) 사업자는 목록에 있다.** 다만 목록에 있다고 승인되는 것은 아니고 Stripe 의 자격 심사와 상품 조건을 통과해야 한다.
- 늦어도 2027년 1월 중순에 이전을 시작하라고 권고한다(전체 4~8주).
- PayPal 구독과 사용량 기반 구독은 이전되지 않는다.

출처: https://docs.lemonsqueezy.com/migration , https://docs.stripe.com/payments/managed-payments/eligibility

## 1. MP 자격

### 1.1 지원 사업장 국가 (확인일 2026-12-28, 37개)

| 지역 | 국가 코드 |
|---|---|
| 북미 (2) | CA, US |
| 유럽 (31) | AT, BE, BG, CH, CY, CZ, DE, DK, EE, ES, FI, FR, GB, GR, HR, HU, IE, IT, LI, LT, LU, LV, MT, NL, NO, PL, PT, RO, SE, SI, SK |
| 아시아태평양 (4) | AU, HK, JP, SG |

- **대한민국(KR): 없다. 미국(US): 있다.**
- 주의할 혼동: 한국은 MP 의 **구매자 결제수단**(국내 카드, 카카오페이, 네이버페이, 삼성페이, PAYCO)과 **세금 대행 대상 국가**(국경 간 판매의 `KR`)에는 들어 있다. 그것은 한국 **판매자**가 MP 를 쓸 수 있다는 뜻이 아니다.
- LS 자체는 한국을 은행 정산 지원국에 넣고 있다. 그래서 LS 는 쓰던 한국 사업자도 MP 로는 못 넘어간다.

출처: https://docs.stripe.com/payments/managed-payments/eligibility , https://docs.stripe.com/payments/managed-payments/how-it-works , https://docs.stripe.com/payments/managed-payments/tax-compliance , https://docs.lemonsqueezy.com/help/getting-started/supported-countries

### 1.2 그 밖의 조건

- 판단 기준은 사업체(법인) 소재지다. 스토어가 둘이면 스토어마다 따로 본다.
- 직접 운영하는 Stripe 계정이어야 한다. Connect 플랫폼, Express 계정, 다른 플랫폼이 통제하는 계정은 안 된다.
- 판매물은 자동 제공되는 디지털 상품이어야 하고 지정 세금 코드(`txcd_...`)를 붙여야 한다(SaaS, AIaaS, 소프트웨어, 게임, 전자책, 영상·음원, 온라인 강좌, 웹호스팅 등).
- 안 되는 것: 실물, 컨설팅·개발·지원 같은 사람 용역, 현장 행사, 1:1 코칭처럼 사람이 개입하는 상품, 다른 플랫폼·마켓을 통한 판매, 권리를 갖지 않은 콘텐츠.
- 낮은 분쟁률과 위험 이력 없음이 유지 조건이다. Stripe 는 구매 60일 안에 일부 경우 직접 환불할 수 있다.
- 구매자 제한국: Ascension Island, China, Cuba, Iran, Kosovo, North Korea, Russia, Syria, Tristan da Cunha.

출처: https://docs.stripe.com/payments/managed-payments/eligibility , https://docs.lemonsqueezy.com/migration/faq

### 1.3 세금 대행 범위의 예외

- 80개국 이상에서 간접세 계산·징수·신고·납부를 대행한다. 목록 밖 국가는 판매자 책임이고 Stripe Tax 만 연동된다(다른 세금 서비스 불가). 그 거래의 청구서는 판매자 상호와 세금 정보로 나간다.
- 국내 판매 예외: 일본 사업자의 일본 내 판매 전부, 싱가포르 사업자의 국내 B2B 판매는 판매자 책임이다.

출처: https://docs.stripe.com/payments/managed-payments/tax-compliance

## 2. MP 에서 안 되거나 달라지는 것

| 항목 | 상태 |
|---|---|
| PayPal | 미지원. 기존 PayPal 구독은 이전 불가 |
| 사용량 기반 구독 | 기존 구독 이전 불가. MP 에서 신규 사용량 과금이 되는지는 미확인(읽은 Stripe 문서에 명시 없음. LS 는 MP 로 새 구독을 받으라고만 안내) |
| 스토어프론트 | 없음. 별도 사이트가 필요(Stripe 는 HTML 파일을 내려받게 해 줌) |
| 파일·링크·라이선스 키 제공 | 없음. 자체 구축 또는 외부 서비스 |
| 제휴(affiliate) | 없음. LS 는 Dub 를 추천(첫해 50% 할인은 LS 지원팀에 요청) |
| 이메일 마케팅 | 없음. 영수증·청구서 등 거래 메일만 Stripe(Link) 발송 |
| 체크아웃 | Stripe Checkout(호스팅·임베드)과 Payment Links 만. LS 오버레이·커스텀 체크아웃은 다시 만든다. 커스텀 도메인 미지원 |
| Elements 연동, Payment Intents 직접 연동 | 미지원 |
| Connect(플랫폼·마켓플레이스) | 미지원 |
| Checkout·Payment Links 밖에서 구독 생성 | 미지원 |
| 구독에 청구 항목(invoice item) 추가, 주기 밖 일회성 청구서 | 미지원 |
| Stripe Tax 외 세금 연동 | 미지원 |
| 상품 variant | 개념이 없어 variant 하나가 Stripe 상품 하나가 된다 |
| 상품 설명 | 일반 텍스트로 바뀌고 약 490자에서 잘림 |
| 상품 이미지 | 앞 8장만 |
| Checkout Session 파라미터 | `automatic_tax`, `tax_id_collection`, `payment_method_types`, `adaptive_pricing`, `custom_text.submit`, `invoice_creation`, 배송 관련 등은 빼야 함 |
| 결제수단 | 카드, Apple Pay, Google Pay, Link 와 일부 현지 수단. Klarna·Afterpay 는 기본 꺼짐(요청 필요), 삼성페이·PAYCO 는 일회성만 |
| 명세서 표기 | `LINK.COM* <descriptor>` (LS 는 `LEMSQZY*`) |
| 구매자 구독 관리 | link.com. Stripe Customer Portal 이나 자체 화면 추가 가능 |

요금: MP 표준은 거래액(간접세 포함)의 3.5% + Stripe 결제 처리 수수료(구독은 Billing 수수료, 환전 수수료 등 별도 가능). LS 에서 이전하면 2027-12-01 까지 MP 수수료가 1.5%(이전 툴킷 설치 시점부터, 처리 수수료는 별도). LS 표준은 5% + $0.50.

출처: https://docs.lemonsqueezy.com/migration/comparison , https://docs.lemonsqueezy.com/migration/guide/faqs , https://docs.lemonsqueezy.com/migration/affiliates , https://docs.stripe.com/payments/managed-payments , https://docs.stripe.com/payments/managed-payments/how-it-works , https://docs.stripe.com/payments/managed-payments/update-checkout

## 3. 일정

| 날짜 | 내용 |
|---|---|
| 2026-11-16 | LS 신규 가입·신규 스토어 중단 |
| 2026-12-02 | 이전 도구(app.lemonsqueezy.com/migration) 공개. FAQ 는 이미 사용 가능하다고 적고 있다 |
| 2027년 1월 중순 | 이전 시작 권장 마감 |
| 2027-03-31 | 모든 거래 처리 중단(갱신 포함), 제휴 프로그램 종료, 이후 LS 에 둔 파일·링크·라이선스 키 접근 불가. 연장 없음 |
| 2027-12-01 | 이전 프로모션 요금(1.5%) 종료 |

소요 4~8주. 구독자 고지 14일이 필수이고 **배치를 나눌 때마다 14일이 다시 붙는다**. 거꾸로 계산하면 마지막 배치 고지는 늦어도 2027-03-17 전에 시작해야 하고(우리 계산), 여유를 두려면 그보다 훨씬 앞서야 한다.

출처: https://docs.lemonsqueezy.com/migration , https://docs.lemonsqueezy.com/migration/guide/faqs , https://docs.lemonsqueezy.com/migration/faq , https://docs.lemonsqueezy.com/migration/affiliates

## 4. 이전 전 준비

1. 자격 확인(사업장 국가, 상품, 계정 유형).
2. 활성 상품·할인, 구독 수와 결제수단, 파일·라이선스 제공 여부를 목록으로 만든다. 활성 구독에 붙은 할인은 남긴다.
3. LS 링크·API·웹훅이 있는 모든 자리(사이트, 메일 시퀀스, SNS, 제휴 링크, 앱 내 결제)를 찾는다. 자동 리다이렉트는 없다.
4. 체크아웃에서 PayPal 을 미리 끈다(새 PayPal 구독이 더 쌓이지 않게).
5. 안 쓰는 상품·할인 보관 처리, 분쟁·연체 정리.
6. 데이터 백업, LS 계정 연락 이메일 최신화.
7. 고객 안내문과 도움말 준비, Q1 출시 일정 조정.

출처: https://docs.lemonsqueezy.com/migration

## 5. 이전 절차 (MP)

### 5.1 설정

- LS 대시보드 Migration 메뉴에서 시작해 「Copy to sandbox」를 누르면 대상 상품·할인·체크아웃 링크가 Stripe 샌드박스에 복사되고 MP 가 켜진다.
- 샌드박스를 실제로 쓸 Stripe 계정(신규 또는 본인이 통제하는 기존 계정)에 연결한다. 고객과 구독은 나중에 그 계정의 라이브로 간다.
- 라이브에 「Lemon Squeezy Migration Toolkit」 앱을 설치한다. 자격 있는 스토어만 쓸 수 있다.
- 잘못 연결했으면 「Restart migration」(샌드박스만 지운다). **LS 신규 주문을 닫은 뒤에는 다시 시작할 수 없다.**
- 복사 대상: 라이브 상품·할인만(테스트 모드 상품 제외). 비활성인데 활성 구독이 있는 상품은 결제 링크 없이 복사된다. 과거 주문은 이전되지 않는다.

출처: https://docs.lemonsqueezy.com/migration/guide/setup , https://docs.lemonsqueezy.com/migration/guide/faqs

### 5.2 샌드박스 시험

- 상품·가격 ID 를 확인한다. 코드가 ID 에 의존하면 Migration Hub 의 상품 매핑 보고서를 쓴다(새 계정이면 라이브 툴킷 설치 후 생기고, 그 전에는 상품 metadata 의 LS ID 를 본다).
- 체크아웃은 Payment Links 또는 `managed_payments.enabled=true` 인 Checkout Session. API 버전 `2025-03-31.basil` 이상.
- 파일·라이선스 제공을 웹훅에 붙인 뒤 구매, 구독, 실패, 환불, 플랜 변경, 중복 웹훅, 지연 결제(성공 전 권한 부여 금지)를 시험한다.

출처: https://docs.lemonsqueezy.com/migration/guide/test , https://docs.stripe.com/payments/managed-payments/set-up

### 5.3 라이브 전환

- 샌드박스에서 나가는 것은 설정을 복사하지 않는다. 새 계정은 배너의 「Switch to live account」로 상품·링크·설정을 골라 복사하고, 기존 계정은 상품·링크를 하나씩 「Copy to live mode」 한다. 툴킷의 「Copy products」는 라이브에서 한 번만 실행되고 라이브 결제 링크까지 만들며 샌드박스 수정분은 안 따라온다(같은 링크를 또 복사하면 중복).
- 할인은 라이브 툴킷 설치 때 LS 에서 직접 복사된다(샌드박스에서 고친 쿠폰은 반영 안 됨).
- 샌드박스 결제 링크에는 **무료체험과 설치비가 없다**. 라이브 링크에서 다시 설정한다.
- 고객 레코드 이전: 최대 72시간. 기존 Stripe 고객과 대조하지 않아 중복이 생길 수 있다. Syria, Ascension Island, Tristan da Cunha 고객은 복사되지 않는다. 완료 후 LS ID 와 Stripe ID 매핑 보고서를 받는다.
- 신규 판매를 Stripe 로 돌리고 LS 의 신규 주문 경로를 끈다. 기존 구독은 취소하지 않는다. 한동안 LS 와 Stripe 웹훅을 함께 운영한다.
- 이벤트 대응(일대일이 아니라 출발점):

| LS | Stripe |
|---|---|
| `order_created` | `checkout.session.completed` (지연 결제는 `checkout.session.async_payment_succeeded`) |
| `subscription_payment_success` | `invoice.paid` + 구독 상태 확인 |
| `subscription_payment_failed` | `invoice.payment_failed` (한 번 실패를 종료로 보지 않는다) |
| `subscription_updated/cancelled/expired` | `customer.subscription.updated/deleted` (기간 말 해지 예약은 즉시 종료가 아니다) |

출처: https://docs.lemonsqueezy.com/migration/guide/go-live

### 5.4 구독 이전

- 순서: 고객 이전 완료 + 신규 판매 전환 확인 → 구독 상품·variant 를 Stripe **상품**에 매핑(가격은 고르지 않는다. 금액·주기를 보존하는 새 Price 가 구독마다 생긴다) → 자격 확인 → 배치 시작.
- **배치를 시작하면 LS 는 신규 주문 API 를 막는다. 되돌릴 수 없다.** 그 뒤 LS 공유 링크를 Stripe 결제 링크로 넘기도록 설정할 수 있다.
- LS 가 고객에게 14일 전 고지 메일을 보낸다. 기간 중 구독은 LS 에서 관리한다. 끝나면 Stripe 가 다시 확인해 옮기고, 성공한 구독은 LS 에서 취소된다. 이전 자체로는 청구가 일어나지 않는다. 여러 배치 가능.
- 보존: USD 반복 금액, 주기, 청구일, 할인, 체험 상태와 종료일, 지원 결제수단. 카드 구독 대부분은 재입력이 없다.
- **고객이 거부(opt-out)하면 이전되지 않고 LS 구독이 취소 처리되어 현재 기간 끝에 끝난다.** 고지 기간 안에는 다시 동의하면 취소가 풀린다.
- 자격 상태: Eligible / Action required / Ineligible / Eligible but not for Managed Payments. 마지막 것은 일반 Stripe Billing 으로 옮길 수 있는데 그때는 **판매자가 MoR** 이 되어 세금·분쟁·결제 지원을 직접 진다. China·Kosovo 구매자 구독이 여기 해당하며, 거절하면 LS 에 그대로 남는다(취소되지 않음).

| 막히는 이유 | 처리 |
|---|---|
| PayPal | 이전 불가. 지원 수단으로 새로 구독하게 하고 옛 구독을 취소해 이중 청구를 막는다 |
| 사용량 기반 | 이전 불가. MP 로 새 구독, 옛 것 취소 |
| Canceled 인데 결제수단 없음 | 이전 불가 |
| 이름·이메일 누락 | 고객이 My Orders 의 Account Settings 에서 수정 |
| 주소·국가·우편번호 누락 | 고객이 Manage Subscription 에서 카드를 올바른 주소로 다시 입력(주소 칸만 저장하면 LS 만 바뀐다). Stripe 고객 객체를 직접 고치거나 추측해 채우지 않는다 |
| 결제수단 없음·미지원 | 새 카드 입력. 체험 중이거나 100% 영구 할인이면 수단 없이도 이전 |
| 미납·연체 | 회수해 active 가 된 뒤 툴킷에서 「Re-run migration」 |
| 제재 심사 | 고객이 Link 확인 절차 완료 또는 심사 대기 |

- 인도 발급 카드는 이전 후 첫 갱신 때 재인증이 필요할 수 있다. 실패 메일과 확인 링크 설정을 미리 켠다(인도 카드는 Stripe 가 자동 재시도하지 않는다).
- Cash App Pay 구독은 MP 로는 가지만 다른 업체로는 못 간다.
- 완료 확인: 구독 매핑 보고서로 배치의 모든 건에 최종 상태가 있는지, 고객·상품 연결, 금액·통화·주기·할인·날짜를 대조한다.
- 웹훅: LS 가 이전된 구독마다 `subscription_migrated` 를 보내고 `meta.migration` 에 `stripe_subscription_id`, `stripe_customer_id`, `stripe_account_id`, `migrated_at` 이 온다. 이때 `status` 가 `expired` 로 보여도 고객 해지가 아니므로 **권한을 끊지 않는다**. Stripe 쪽 첫 이벤트는 보통 다음 갱신 때 온다. 테스트 모드 시뮬레이션은 Stripe ID 가 null 이다. 구독 이전 자체는 샌드박스·테스트 모드에서 돌려 볼 수 없다.

출처: https://docs.lemonsqueezy.com/migration/guide/subscriptions , https://docs.lemonsqueezy.com/migration/guide/eligibility , https://docs.lemonsqueezy.com/migration/guide/faqs , https://docs.lemonsqueezy.com/migration/digital-fulfillment , https://docs.lemonsqueezy.com/help/webhooks/event-types

## 6. 디지털 제공·라이선스 키 옮기기

- 시점: 신규 판매 전환 전에 대체 제공 수단을 갖추고, 구독 이전 전에 기존 키·활성화 기록을 옮긴다. 남은 LS 구독은 LS 흐름을 유지한다.
- 2027-03-31 뒤에는 LS 의 파일·링크·키와 **License API 가 모두 끊긴다**. 배포된 소프트웨어가 LS 주소로 키를 확인한다면 새 주소를 담은 판을 일찍 내보내야 한다.
- API 로 가져올 것: 고객, 주문, 주문 항목, 구독, 라이선스 키, 활성화(instance), 상품, variant, 파일. 키 문자열·활성화 한도·instance identifier 를 그대로 보존한다.
- API 제약: 분당 300회, 파일 `download_url` 은 1시간 유효, 파일당 하루 10회(IP 기준). **variant 의 링크는 API 가 주지 않아** 대시보드에서 손으로 옮긴다.
- 외부 업체를 고를 때는 구독·라이선스·활성화 이력·고객 권한까지 옮길 수 있는지 시험으로 확인한다.

출처: https://docs.lemonsqueezy.com/migration/digital-fulfillment

## 7. 지원 안 되는 국가의 판매자 (한국 사업자 포함)

LS 는 MP 로 옮겨 주지 않는다(Migration Hub 가 보이지 않는다). 2027-03-31 전에 둘 중 하나를 해야 한다.

1. **다른 업체로 이전.** 업체가 확인해 줘야 할 것: 내 사업장 국가 지원, 구매자 국가와 결제수단, 세금 대행 범위와 남는 의무, 필요한 기능. MoR 이 아닌 업체로 가면 모든 관할의 세금 의무가 판매자에게 온다.
   - 구독·데이터를 옮기려면 LS 의 my account > settings > migration 의 접수 양식을 낸다. **다른 업체로는 카드 결제 구독만** 옮길 수 있다. 전달 형식, 소요 시간, 비용은 미확인.
2. **지원 국가에 법인 설립**(예: Stripe Atlas 로 미국 법인. 설립 7일 안에 Stripe Treasury 계정을 열면 무료일 수 있다고 안내). 설립 뒤 LS 지원팀에 이전 도구 권한을 요청한다. 세무·법률 자문이 먼저다.

제휴 프로그램은 새 업체가 지원하는지 따로 확인한다.

**우리 미국 법인에 대한 메모(추론, 미확인):** MP 는 사업장 국가를 보므로 미국 법인이면 국가 조건은 맞는다. 다만 LS 스토어가 한국 사업자로 등록돼 있으면 Migration Hub 가 안 보일 수 있고, 판매 주체를 미국 법인으로 바꾸는 일은 계약·세무·고객 고지가 걸린다. LS 지원팀에 먼저 확인한다.

출처: https://docs.lemonsqueezy.com/migration , https://docs.lemonsqueezy.com/migration/faq , https://docs.lemonsqueezy.com/migration/guide , https://docs.lemonsqueezy.com/migration/guide/faqs , https://docs.lemonsqueezy.com/migration/affiliates , https://www.lemonsqueezy.com/migration-offer

## 8. 데이터 내보내기, 정산, 세금 서류

| 대상 | 방법 |
|---|---|
| 주문 | Orders 화면 Export → CSV 가 스토어 소유자 메일로 옴. 열: identifier, order_number, 상품·variant, 이름, 이메일, city, country, postal_code, card_brand, card_last_four, currency, currency_rate, subtotal, discount_total, tax, total, tax_name, tax_rate, tax_number, date_utc (금액은 USD 센트) |
| 구독자(이메일) | Export → 다운로드 링크 메일. identifier, name, email, status, country, 발송·열람·클릭 수, 해지일, 생성일 |
| 고객·구독·키·파일 | API 로 수집(6절). 구독의 CSV 내보내기는 읽은 문서에 없어 미확인 |
| 매핑 | MP 이전 시 고객·상품·구독 매핑 보고서 |
| 카드 정보 | 직접 내보낼 수 없다. MP 이전 또는 접수 양식을 통한 업체 이전 |
| 세금 서류 | 정산받던 계정(Stripe Express, PayPal, Wise)에서 발급. 2027·2028년에 필요한 조치는 추후 안내(미확인) |

- 완료 거래 수익은 계정 상태가 정상이면 전액 지급. 계정을 닫으면 $50 최소액 미만 잔액도 지급. 2027-03-31 뒤의 환불·분쟁 처리 방식은 미확인.

출처: https://docs.lemonsqueezy.com/help/orders/exporting-orders , https://docs.lemonsqueezy.com/help/email/exporting-subscribers , https://docs.lemonsqueezy.com/migration , https://docs.lemonsqueezy.com/migration/faq

## 9. 개발 연동 흐름 (우리 MoR 설계 참고)

### 9.1 기본

- 순서: 스토어 생성(처음은 테스트 모드) → 상품·variant → 정산 수단 → 활성화 심사(1~2영업일) → 테스트 상품을 「Copy to Live Mode」(ID 가 바뀐다) → 판매.
- API: `https://api.lemonsqueezy.com/v1/`, JSON:API(`application/vnd.api+json`), Bearer 키. 키는 한 번만 보이고 이름은 못 바꾸며 테스트·라이브가 분리된다. 키는 스토어가 아니라 사용자에 묶인다.

출처: https://docs.lemonsqueezy.com/guides/getting-started , https://docs.lemonsqueezy.com/guides/developer-guide , https://docs.lemonsqueezy.com/guides/developer-guide/getting-started , https://docs.lemonsqueezy.com/guides/tutorials/nextjs-saas-billing

### 9.2 결제 받기

- 고정 링크 `/checkout/buy/<variant>` 를 공유한다. 열면 변하는 `?cart=` 주소는 1회용이라 공유하면 안 된다.
- `POST /v1/checkouts`(store + variant)로 동적 생성: 이메일·이름·주소·세금번호·할인 미리 채우기, `custom` 데이터(웹훅의 `meta.custom_data` 로 돌아온다), `custom_price`(최소 단위, 세금 별도, 구독은 갱신에도 유지되고 플랜을 바꾸면 사라짐, URL 파라미터로는 불가), 상품 정보 덮어쓰기, `redirect_url`, 영수증 문구, `expires_at`.
- `preview: true` 로 결제 전 세금·할인 합계를 계산해 준다.
- 화면: 호스팅 또는 Lemon.js 오버레이(`LemonSqueezy.Url.Open`, 이벤트 `Checkout.Success`, `PaymentMethodUpdate.*`). `?embed=1`, `logo=0`, `button_color` 로 꾸민다.
- iOS 앱은 서버가 checkout 을 만들고 웹뷰로 연다(앱 안 결제 정책 적합 여부는 문서가 다루지 않음).

출처: https://docs.lemonsqueezy.com/guides/developer-guide/taking-payments , https://docs.lemonsqueezy.com/guides/developer-guide/lemonjs , https://docs.lemonsqueezy.com/guides/tutorials/preview-checkout-total , https://docs.lemonsqueezy.com/guides/tutorials/in-app-purchases , https://docs.lemonsqueezy.com/guides/tutorials/sell-on-framer

### 9.3 저장할 값

- 주문 `id`. 구독은 `id`, `order_id`, `customer_id`, `product_id`, `variant_id`, `first_subscription_item.id`·`quantity`, `status`, `trial_ends_at`, `renews_at`, `ends_at`, 카드 브랜드·끝 4자리.
- 결제수단 변경·고객 포털 URL 은 서명 URL 이고 6시간만 유효하다. 누를 때 다시 받는다. 서명 없는 `/billing` 은 이메일 매직링크 로그인.

출처: https://docs.lemonsqueezy.com/guides/developer-guide/taking-payments , https://docs.lemonsqueezy.com/guides/developer-guide/customer-portal , https://docs.lemonsqueezy.com/guides/tutorials/customer-portal-for-saas

### 9.4 웹훅

- 주요 이벤트: `order_created/refunded`, `dispute_created/resolved`, `customer_updated`, `subscription_created/updated/cancelled/resumed/expired/paused/unpaused/plan_changed`, `subscription_payment_success/failed/recovered/refunded`, `subscription_migrated`, `license_key_created/updated`, `affiliate_activated`.
- `X-Signature` = 원문 본문의 HMAC-SHA256(hex). 상수 시간 비교.
- 200 이 아니면 5초, 25초 뒤 두 번 더 보내고 끝. 그 뒤는 대시보드에서 수동 재전송. 받은 즉시 저장하고 200, 처리는 뒤에서 하고 여러 번 처리해도 안전하게 만든다.
- 테스트 모드는 구독 이벤트 시뮬레이션이 있다(갱신 이벤트는 실제 갱신이 한 번 있어야 함, 일 단위 상품으로 만든다).
- 설계 교훈(우리 판단): 재시도 3회는 너무 짧다. 우리 제품은 더 긴 재시도, 이벤트 ID, 재전송 API 를 둔다.

출처: https://docs.lemonsqueezy.com/guides/developer-guide/webhooks , https://docs.lemonsqueezy.com/guides/developer-guide/testing-going-live , https://docs.lemonsqueezy.com/guides/tutorials/webhooks-nextjs , https://docs.lemonsqueezy.com/help/webhooks/event-types

### 9.5 구독 관리

- 플랜 변경: `PATCH /v1/subscriptions/{id}` 의 `variant_id`. 기본은 일할 계산을 다음 갱신에 합산. `invoice_immediately` 로 즉시 청구, `disable_prorations` 로 끔(둘 다 주면 끄는 쪽이 우선).
- 해지: `DELETE` → `cancelled`, `ends_at` 까지 접근 유지, 그 전에 `cancelled:false` 로 복구. 지나면 `expired`(복구 불가).
- 일시정지: `pause.mode` = `free`(무료 제공) 또는 `void`(제공 불가), `resumes_at` 선택, `pause:null` 로 해제.
- 청구일: `billing_anchor`(일할 발생, null/0 은 오늘로 바꾸며 체험 종료).
- 결제 실패: 4회 재시도 후 선택적 독촉 메일.
- 접근 허용 상태 권장: `on_trial`, `active`, `cancelled`, `past_due`, (선택) `paused`.
- 무료체험: 앱에서 기간만 세는 방식(카드 없음) 또는 상품의 trial 설정(카드 먼저 받음).

출처: https://docs.lemonsqueezy.com/guides/developer-guide/managing-subscriptions , https://docs.lemonsqueezy.com/guides/tutorials/change-subscriber-plan , https://docs.lemonsqueezy.com/guides/tutorials/saas-free-trials , https://docs.lemonsqueezy.com/guides/tutorials/saas-subscription-plans

### 9.6 요금 모델과 사용량

- 정액(단가, 묶음), 구간(volume, graduated, 구간별 고정비 가능).
- 수량 과금: 선불, `PATCH /v1/subscription-items/{id}` 의 `quantity`, 늘면 일할분을 다음 청구에.
- 사용량 과금: 후불, 가입 때 0원, `POST /v1/usage-records`(`increment` 또는 `set`), 집계는 합계·기간 내 최근·전체 최근·최대. `current-usage` 로 조회.

출처: https://docs.lemonsqueezy.com/guides/developer-guide/usage-based-billing , https://docs.lemonsqueezy.com/guides/tutorials/usage-based-subscriptions

### 9.7 라이선스 키

- 상품·variant 설정(기간, 활성화 수). 구독 상품의 키는 구독 수명을 따른다.
- `POST /v1/licenses/activate`(`license_key`, `instance_name`) / `validate`(선택 `instance_id`) / `deactivate`. 상태 `inactive/active/expired/disabled`.
- 앱은 응답의 `store_id`·`product_id`·`variant_id` 를 확인해야 다른 상품 키가 통하지 않는다. 키 비활성화(disable)는 튜토리얼이 「API 로는 안 된다」고 적지만 API 문서의 license key 수정에는 `disabled` 값이 있다(튜토리얼이 낡은 것으로 보임, 실제 호출은 미확인).

출처: https://docs.lemonsqueezy.com/guides/tutorials/license-keys , https://docs.lemonsqueezy.com/api/license-keys/update-license-key

### 9.8 부가 기능

- 반복 할인: 개월 수 지정 또는 영구(연 구독은 24 로 두면 두 번 적용). 구매력 평가 할인은 ParityDeals 가 할인코드를 만든다.
- 제휴 추적: `affiliate.js` 로 맞춤 랜딩에서 코드 추적.
- 커스텀 도메인: A 레코드, 스토어프론트·포털·결제수단 URL 에 적용. 고객 지원 도구 연동 예: Fernand.

출처: https://docs.lemonsqueezy.com/guides/tutorials/expiring-subscription-discounts , https://docs.lemonsqueezy.com/guides/tutorials/ppp-with-paritydeals , https://docs.lemonsqueezy.com/guides/tutorials/affiliate-landing-pages , https://docs.lemonsqueezy.com/guides/tutorials/custom-domain , https://docs.lemonsqueezy.com/guides/tutorials/fernand , https://docs.lemonsqueezy.com/guides , https://docs.lemonsqueezy.com/guides/tutorials

## 10. 우리 제품 이전 시 점검할 것 (우리 추론)

- 판매 주체(어느 법인의 LS 스토어인가)부터 확인한다. 한국 사업자면 MP 는 선택지가 아니다.
- `custom_price` 와 오버레이를 쓰는 자리는 다시 설계한다.
- PayPal 구독자, 사용량 구독, 라이선스 키 사용 여부를 LS 에서 세어 본다.
- 웹훅 처리기에 `subscription_migrated` 를 넣고 `expired` 를 해지로 처리하지 않는지 확인한다.
- 갱신 지급 로직이 LS variant ID 에 묶여 있으면 Stripe 상품 ID 매핑을 함께 둔다.
