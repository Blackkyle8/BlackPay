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
| 판매자 | `/signup`, `/dashboard` (메일 확인, 심사 요청, 상품, 주문·환불, 구독, 정산, API 키, 웹훅, 2차 인증·복구 코드, 비밀번호) |
| 구매자 | `/checkout/:id`, `/portal`(시험 모드만) |
| 운영자 | `/admin` (심사, 정산, 분쟁, 대조), 주문 검색·환불, 회계(나라별 세금, CSV, 납부 기록), 사용자(2차 인증 해제), 실패, 감사 기록 |
| 개발자 | `/v1/products`, `/v1/checkouts`, `/v1/orders`, `/v1/orders/:id/refund`(Idempotency-Key 필수), `/v1/subscriptions`, `/v1/licenses/validate` (Bearer 키) |

웹훅 본문은 `X-Signature`(HMAC-SHA256, 16진수)로 서명하고 `X-Event-Name` 에 이벤트 이름을 싣는다.

## 판매 기능
할인 코드, 무료 체험(카드만 등록), 요금제 변경(다음 결제부터), 일시정지, 내려받기 파일(DB에 저장, 10MB·상품당 5개·판매자당 100MB),
스토어 페이지(`/s/주소`), 제휴 링크(수수료는 판매자가 직접 지급하고 기록), 구매자 소식 메일(확인 링크를 누른 사람에게만, `(광고)` 표시와 수신 거부).

## 남은 것 (실제 돈을 받기 전에)
- [ ] 미국 법인 확인과 Stripe 의 MoR 모델 서면 승인
- [ ] Stripe 시험 키로 결제, 저장 카드 청구, 분쟁, 환불, 세금 계산·기록을 실제로 확인 (어댑터는 한 번도 안 불렀다)
- [ ] 메일 업체(Resend) 연결 확인
- [ ] 세무: 어느 나라·주에 등록해야 하는지, 신고 주기, 세금계산서·역과세(사업자 구매자) 처리는 세무사가 정한다. 신고와 납부는 사람이 하고 여기에는 기록만 한다
- [ ] USD 만 받는다. 현지 통화와 환산 회계는 없다
- [ ] 약관·개인정보 처리의 법률 검토
- [ ] 서버 배포(One Server 프로젝트 비용 승인), 백업, 예비 서버
- [ ] 결제사 정산 내역(수수료 포함)과 원장의 자동 대조
- [ ] 결제사 수수료를 원장에 비용으로 기록

| 문서 | 내용 |
|---|---|
| [docs/plan/01-product.md](docs/plan/01-product.md) | 대상, 범위, 요금과 남는 돈, 관문, 중단 조건, 정할 것 |
| [docs/plan/02-architecture.md](docs/plan/02-architecture.md) | 구성, 데이터, 원장, 결제 흐름, API와 웹훅, 보안 |
| [docs/plan/03-screens.md](docs/plan/03-screens.md) | 화면 목록과 상태 |
| [docs/plan/04-roadmap.md](docs/plan/04-roadmap.md) | 단계, 날짜, 지금 할 일 |
| [docs/plan/05-risk.md](docs/plan/05-risk.md) | 판매자 심사, 보류·적립금, 문제 대응 |
| [config/policy.json](config/policy.json) | 요금과 정산 규칙 값 |
| [docs/reference/lemonsqueezy/](docs/reference/lemonsqueezy/README.md) | Lemon Squeezy 요약, 요금, 캡처 |
