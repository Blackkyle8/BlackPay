# BlackPay

디지털 상품(SaaS, 다운로드, 라이선스)을 우리가 판매자(Merchant of Record)로서 팔고 정산해 주는 서비스.
시험 모드에서 결제부터 정산까지 돌아간다. **실제 돈은 아직 받을 수 없다**(아래 "남은 것").

## 실행
```sh
npm install
npm test            # Postgres 16 이 있으면 임시 DB 를 띄워 돈다
DATABASE_URL=postgres://... PROVIDER=fake PUBLIC_URL=http://localhost:3000 npm start
DATABASE_URL=postgres://... node --experimental-strip-types src/make-admin.ts 내메일   # 먼저 /signup 으로 가입
```
`PROVIDER=stripe` 는 `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` 이 필요하고 웹훅 주소는 `/webhooks/stripe`
(`payment_intent.succeeded`, `refund.created`, `refund.failed`, `charge.dispute.funds_withdrawn`, `charge.dispute.closed`)다.

## 화면과 API
| 누구 | 주소 |
|---|---|
| 판매자 | `/signup`, `/dashboard` (심사 요청, 상품, 주문·환불, 구독, 정산, API 키, 웹훅) |
| 구매자 | `/checkout/:id`, `/portal`(시험 모드만) |
| 운영자 | `/admin` (심사, 정산, 분쟁, 원장 합계) |
| 개발자 | `/v1/products`, `/v1/checkouts`, `/v1/orders`, `/v1/orders/:id/refund`(Idempotency-Key 필수), `/v1/subscriptions`, `/v1/licenses/validate` (Bearer 키) |

웹훅 본문은 `X-Signature`(HMAC-SHA256, 16진수)로 서명하고 `X-Event-Name` 에 이벤트 이름을 싣는다.

## 남은 것 (실제 돈을 받기 전에)
- [ ] 미국 법인 확인과 Stripe 의 MoR 모델 서면 승인
- [ ] Stripe 시험 키로 결제, 저장 카드 청구, 분쟁, 세금 계산을 실제로 확인 (어댑터는 문서만 보고 썼고 한 번도 안 불렀다)
- [ ] 메일 발송: 영수증, 내 주문 링크, 갱신 전 알림. 지금은 실결제 모드에 `/portal` 이 없다
- [ ] 구독의 카드 변경 화면
- [ ] 판매자 2차 인증, 정산 계좌 등록, 송금(지금은 사람이 보내고 "보냄" 표시)
- [ ] 한국 판매자 송금 방법 확인
- [ ] 약관·개인정보 처리의 법률 검토, 판매세·VAT 등록
- [ ] 서버 배포(One Server 프로젝트 비용 승인), 백업, 예비 서버
- [ ] 결제사 정산 내역과 원장의 자동 대조

| 문서 | 내용 |
|---|---|
| [docs/plan/01-product.md](docs/plan/01-product.md) | 대상, 범위, 요금과 남는 돈, 관문, 중단 조건, 정할 것 |
| [docs/plan/02-architecture.md](docs/plan/02-architecture.md) | 구성, 데이터, 원장, 결제 흐름, API와 웹훅, 보안 |
| [docs/plan/03-screens.md](docs/plan/03-screens.md) | 화면 목록과 상태 |
| [docs/plan/04-roadmap.md](docs/plan/04-roadmap.md) | 단계, 날짜, 지금 할 일 |
| [docs/plan/05-risk.md](docs/plan/05-risk.md) | 판매자 심사, 보류·적립금, 문제 대응 |
| [config/policy.json](config/policy.json) | 요금과 정산 규칙 값 |
| [docs/reference/lemonsqueezy/](docs/reference/lemonsqueezy/README.md) | Lemon Squeezy 요약, 요금, 캡처 |
