# Lemon Squeezy 도움말 정리 (MoR 제품 참고용)

- 확인일: 2026-12-28
- 근거: Lemon Squeezy 공개 도움말 페이지에서 뽑은 글. 문장은 우리 말로 다시 썼다. 출처 주소는 각 절 끝에 있다(`D` = `https://docs.lemonsqueezy.com/help`).
- **Lemon Squeezy 는 2027-03-31 에 서비스를 종료한다고 각 페이지 상단에 적혀 있고, 신규 가입은 더 받지 않는다.** 팀은 후속으로 Stripe Managed Payments 를 만들었고 이전 안내를 두고 있다(https://docs.lemonsqueezy.com).
- 내부 참고 전용이다. 동작을 직접 시험하지 않았고, 화면 이미지는 글 추출에 포함되지 않아 확인하지 못했다. 불분명한 것은 `미확인`, 페이지끼리 어긋나는 것은 "페이지 간 모순" 절에 모았다.

## 1. 한눈에 보기

- 판매자를 대신해 판매 주체(Merchant of Record)가 된다. 결제, 판매세·VAT 징수와 납부, 환불, 차지백, PCI 준수 책임을 Lemon Squeezy 가 진다.
- 고객 카드 명세서에는 `LEMSQZY*STORE` 로 찍힌다(STORE 는 스토어 식별자).
- 판매 대상은 Lemon Squeezy 안에서 전달(이행)할 수 있는 디지털 상품이 원칙이다.
- 결제는 모두 USD 로 처리한다. 화면 표시 통화만 다를 수 있다.

출처: D/payments/merchant-of-record, D/payments, D/getting-started/statement-descriptor, D/getting-started/activate-your-store, D/payments/currencies

## 2. 가입, 스토어 활성화, 신원 확인

### 활성화
- 새 스토어는 테스트 모드다. 실판매 전에 두 단계를 거친다: (1) 사업과 고객에 관한 설문 (2) 신원 확인.
- 심사는 보통 영업일 2~3일.
- 모든 스토어에 KYC·KYB 와 상품의 약관·이용 정책 부합 여부를 검토한다.
- 승인 경향: 플랫폼에서 전달 가능한 디지털 상품(전자책, PDF, 디자인 자산, 사진, 오디오, 영상 등)은 대부분 승인. 플랫폼 밖에서 전달하는 서비스·상품(실물, 디자인 용역, 렌털, 비공개 텔레그램 그룹 접근 등)은 보통 거절. 단 구독·라이선스 키로 이행을 관리하는 SaaS, 프리미엄 강의, 멤버십은 보통 허용.
- 거절돼도 다시 신청할 수 있다. 대기 사유로 드는 것: 신청 폭주, 위험 평가, 지원 범위 밖 상품, 지원하지 않는 국가.

### 신원 확인과 재확인
- 일반 설정에서 개인 정보를 입력하고 정부 발급 신분증 사진을 올린다. 은행 지급 계좌를 연결할 때도 확인을 요청할 수 있다.
- 일부 고객은 주기적 재확인 대상이다. 보통 새 스토어를 만들거나 계정에 큰 변화가 있을 때다. 메일로 알린다. 대개 즉시 끝나지만 영업일 2~3일이 걸리기도 한다. 모든 계정 유형(제휴자 포함)에 적용되고 구매자에게는 보이지 않는다.
- 재확인을 안 하면 지급이 멈춘다(수금까지 멈춘다는 설명은 모순 절 참고).

### 2단계 인증, 테스트 모드
- 2FA 는 인증 앱 QR 방식이고 복구 코드 12개(각 1회용, 다 쓰면 새로 발급).
- 테스트 모드: 결제, 상품, 할인, 구독, 라이선스 키, 웹훅, API 를 시험할 수 있다. API 키는 테스트·라이브가 분리된다. 테스트 구매의 파일 내려받기는 꺼져 있고 영수증 메일은 본인과 팀원에게만 간다.
- 테스트 상품·할인은 활성화 후 자동으로 넘어가지 않고 "Copy to Live Mode" 로 복사한다.
- 테스트 카드: Visa 4242 4242 4242 4242, Mastercard 5555 5555 5555 4444, Amex 3782 822463 10005, 잔액 부족 4000 0000 0000 9995, 만료 4000 0000 0000 0069, 3D Secure 4000 0027 6000 3184. 유효기간은 미래 날짜, CVC 는 임의 3자리. 테스트에 실카드를 쓰면 스토어가 정지될 수 있다.

### 팀
- 역할은 Owner(최초 생성자, 지원팀을 통해서만 변경)와 Member. Member 는 Teams, Billing, Plans, Payouts 설정을 제외한 전부에 접근한다. 초대·제거는 Owner 만. 초대 링크는 24시간 유효. 스스로 스토어에서 나갈 수 없다.
- 계정 하나로 스토어를 여러 개 만들 수 있다. 스토어 비활성화는 지원팀에 요청한다.

출처: D/getting-started/activate-your-store, D/getting-started/verify-your-identity, D/getting-started/two-factor-authentication, D/getting-started/test-mode, D/online-store/teams, D/your-account, D/your-account/multiple-stores

## 3. 수수료

### 플랫폼 수수료
총 결제액(세금 포함) 기준으로 주문 시점에 떼어 간다. 예시에서 확인되는 기본값은 **$0.50 + 5%** 이고, 아래가 더 붙는다.

| 조건 | 추가 |
|---|---|
| 미국 외(국제) 거래 | +1.5% |
| PayPal 거래 | +1.5% |
| 구독 결제 | +0.5% |
| 장바구니 이탈 메일로 되살린 매출 | +5% |
| 제휴 추천 주문(판매자 부담) | +3% |

- 상품가 $10 미만, 대량 거래, 대규모 사업은 영업팀에 맞춤 가격 문의.
- 예시(프랑스 고객, VAT 20%, 카드): 상품 $20.00, 세금 $4.00, 합계 $24.00, 수수료 $2.06, 순수익(합계 - 세금 - 수수료) $17.94.
- 예시(영국 고객, $15.00 + VAT 20%): 합계 $18.00, 수수료 $1.67, 순수익 $13.33.
- 세금 포함가 예시($15.00 안에 VAT $2.50): 수수료 $1.56, 순수익 $10.94 (이 $1.56 은 공식과 안 맞는다. 모순 절 참고).

### 지급 수수료(판매자)
| 방식 | 미국 계좌 | 미국 외 |
|---|---|---|
| Stripe(은행) | 무료 | 지급액의 1% |
| PayPal | 건당 $0.50 | 3% (상한 $30) |

### 제휴 관련 수수료
- 제휴자는 추천 커미션의 2%를 낸다. 예: 상품 $20, 커미션 30% = $6.00, 수수료 $0.12, 수령 $5.88.
- 제휴자 지급의 PayPal 처리 수수료: 미국 내 $0.25 정액, 미국 외 2% (상한 $20). Lemon Squeezy 의 지급 처리 수수료는 없다.
- 판매자 예시($20, VAT 20%, 커미션 30%): 수수료 $2.78($0.50 + 5% + 국제 1.5% + 제휴 3%), 커미션 $6.00, 순수익 $11.22.

### 기타
- 환전: 결제 시 표시 통화를 USD 로 바꾸는 중간시장환율 환전에는 추가 수수료가 없다.
- 차지백 분쟁 수수료 $15 (9절).
- 이메일 마케팅은 별도 유료 요금제(금액 미확인).

출처: D/getting-started/fees, D/payments/sales-tax-vat, D/affiliates-for-merchants/fees, D/affiliates-for-affiliates/fees, D/affiliates-for-affiliates/payouts, D/payments/currencies

## 4. 지급(payout)

- 수단: 은행 계좌(Stripe 처리) 또는 PayPal(개인·기업 가능, 인증된 계정이어야 함). Settings » Payout 에서 설정.
- 일정: 매월 1일과 15일에 직전 지급 이후의 판매를 모아 지급 건을 만든다. 순매출은 13일 보류 후 14일과 28일에 지급. 은행 반영까지 1~5일. 예: 4일 판매는 15일 생성, 28일 지급.
- 최소 지급액 **$50**. 못 미치면 "Pending" 으로 다음 주기에 이월.
- 통화: 지급은 USD. 은행 지급은 선택한 통화로 지급 시점 중간시장환율 환전. PayPal 지급은 USD(PayPal 쪽 환전·출금 수수료 가능).
- 지급마다 역발행 청구서(reverse invoice)를 자동 생성해 판매자가 따로 청구서를 낼 필요가 없다. "Payout invoice info" 에 상호·주소·세금번호를 넣을 수 있고 이전 건에도 소급 반영된다.
- W-8/W-9 가 없으면 지급이 막힐 수 있다(8절). 재확인 미완료도 지급 중지 사유.

출처: D/getting-started/getting-paid, D/payments/currencies, D/tax-forms

## 5. 지원 국가

- 판매자·제휴자: 은행 또는 PayPal 지급을 받을 수 있는 국가면 이용 가능. PayPal 지급은 200개 이상 국가·지역.
- 구매자: 아래 "결제 불가 국가" 를 제외한 전 국가에서 구매 가능.

### 은행 지급 지원 국가(119개, 페이지에 적힌 순서)
Albania, Algeria, Angola, Antigua and Barbuda, Argentina, Armenia, Australia, Austria, Azerbaijan, Bahamas, Bahrain, Bangladesh, Belgium, Benin, Bhutan, Bolivia, Bosnia and Herzegovina, Botswana, Brunei Darussalam, Bulgaria, Cambodia, Canada, Chile, Colombia, Costa Rica, Croatia, Cyprus, Czech Republic, Côte d'Ivoire, Denmark, Dominican Republic, Ecuador, Egypt, El Salvador, Estonia, Ethiopia, Finland, France, Gabon, Gambia, Germany, Ghana, Greece, Guatemala, Guyana, Hong Kong, Hungary, Iceland, India(주 1), Indonesia, Ireland, Israel, Italy, Jamaica, Japan, Jordan, Kazakhstan, Kenya, Kuwait, Lao People's Democratic Republic, Latvia, Liechtenstein, Lithuania, Luxembourg, Macao, Madagascar, Malaysia, Malta, Mauritius, Mexico, Moldova, Monaco, Mongolia, Morocco, Mozambique, Namibia, Netherlands, New Zealand, Niger, Nigeria, North Macedonia, Norway, Oman, Pakistan, Panama, Paraguay, Peru, Philippines, Poland, Portugal, Qatar, Republic of Korea (ROK), Romania, Rwanda, Saint Lucia, San Marino, Saudi Arabia, Senegal, Serbia, Singapore, Slovakia, Slovenia, South Africa, Spain, Sri Lanka, Sweden, Switzerland, Taiwan, Tanzania, Thailand, Trinidad and Tobago, Tunisia, Turkey, United Arab Emirates, United Kingdom, United States, Uruguay, Uzbekistan, Vietnam

주 1: 2024년 5월부터 Stripe 가 인도 신규 계정을 초대제로만 받는다. 사전 승인된 Stripe 계정이 없으면 PayPal 지급을 써야 한다.

### 결제 불가 국가(구매자, 18개 항목)
Central African Republic, Cuba, Democratic People's Republic of Korea, Democratic Republic of the Congo, Eritrea, Guinea-Bissau, Iran, Iraq, Lebanon, Libya, Mali, North Korea, Russian Federation, Somalia, South Sudan, Sudan, Syrian Arab Republic, Yemen
(Democratic People's Republic of Korea 와 North Korea 는 같은 나라가 두 번 적혀 있어 실제로는 17개국이다.)

출처: D/getting-started/supported-countries, D/affiliates-for-affiliates/payouts

## 6. 금지 상품

위반하면 사전 통지 없이 검토 상태가 되거나 정지될 수 있다. 판단이 애매하면 판매 전에 지원팀에 묻는다. 허용 예: 소프트웨어·SaaS, 전자책, PDF, 디자인 자산, 사진, 오디오, 영상.

| 묶음 | 금지 항목 |
|---|---|
| 성인 | 모든 성적·음란 콘텐츠(NSFW 챗봇 포함), 데이팅 사이트 |
| 용역·실물 | 모든 서비스(마케팅, 디자인, 웹 개발, 컨설팅 등), 모든 실물 상품 |
| 방송·감시 | IPTV 서비스, 스파이웨어·자녀 감시 앱 |
| 기부 | 상품이 없거나 가격이 상품 가치를 넘는 기부·자선 |
| 권리 | 라이선스·지식재산권이 없는 상품·콘텐츠, 위조품, PLR·MRR(재판매권만 있고 원저작권이 없는 것) |
| 중개·광고 | 구인 게시판, 뉴스레터·웹·SNS 광고 판매, 남의 상품을 대신 파는 마켓플레이스 |
| 결제사 제한 | 결제 파트너가 제한하는 모든 상품 |
| 불법·연령 제한 | 마약과 도구, 주류, 담배, 전자담배 |
| 규제 상품 | CBD, 도박, 무기·탄약, 유료 경매, 경품·복권, business-in-a-box, 재택 부업, 일확천금류 |
| 규제 서비스 | 부동산, 모기지, 대출, 텔레마케팅, 통신, 방문판매, 파산, 법률, 머천트, 채무 구제·추심, 은행·금융, 환전, 보증(warranties) 등 |
| 기타 | 타임셰어, 약국·의약품·건강기능식품, 과제 대행, 다단계·피라미드·IBO, NFT·암호화폐 관련 |

출처: D/getting-started/prohibited-products

## 7. 세금

### 판매세·VAT
- MoR 이므로 판매세·VAT 를 Lemon Squeezy 가 징수·신고·납부한다. 주문에 붙은 세금은 다음 지급에서 차감된다.
- 판매자는 판매세를 따로 신고할 필요가 없는 것이 원칙이지만, 지급받은 돈에 대한 소득세는 본인 책임이다(현지 전문가 상담 권고).
- 세금 포함가(tax-inclusive)를 일반 설정에서 켤 수 있고 스토어의 모든 상품에 적용된다. 켜면 표시가가 최종가, 끄면 표시가 + 세금. 구독의 이후 청구서에는 설정이 반영되고 과거 청구서는 바뀌지 않는다.
- 고객은 사업자 세금번호를 결제 때 넣거나(`checkout[tax_number]`) Customer Portal 에서 바꿀 수 있다(이후 결제·청구서에 적용).

### 세금 분류(상품마다 선택)
| 분류 | 뜻과 예 |
|---|---|
| SaaS (개인) | 업무 밖 개인용 클라우드 소프트웨어. 업무·개인 겸용이면 이쪽을 고른다(Google Workspace, Dropbox, Shopify 예시) |
| SaaS (기업) | 기업만 쓰는 클라우드 소프트웨어(Salesforce, Workday) |
| 주문형 온라인 강의 | 온라인으로 보고 내려받는 교육(Duolingo) |
| 소프트웨어 | 내려받아 쓰는 기성 소프트웨어(MS Office, Photoshop, 백신) |
| 온라인 영상 | 소리 있는 영상의 스트리밍·영구 다운로드(영화, 웨비나 녹화). 영상 인사 카드·게임 제외 |
| 정보 서비스 | SaaS 가 아닌 전자 정보 제공(뉴스 구독, 연구 DB, 디지털 잡지) |
| 전자책 | 영구 다운로드 도서류 |
| 디지털 그래픽/템플릿 | 뉴스레터, 템플릿, 그래픽(일러스트, 아이콘, 이모지). 뉴스레터·템플릿·그래픽이 각각 별도 선택지인지는 `미확인` |
| 비디오 게임 | 내려받아 소장하는 게임(도박·베팅 제외) |
| 디지털 상품·서비스 | 사람 개입이 적은 온라인 서비스(웹 호스팅, 파일 저장, 클라우드) |

### 판매자·제휴자 세무 서류(미국 회사라서 필요)
- 미국인·미국 법인: W-9 (TIN 은 SSN 또는 EIN). 그 외: W-8 (tax-forms 페이지는 "W-8B" 라고 적는다).
- 스토어 소유자 1명 기준. 법인 가능, 파트너십은 불가(파트너 한 명을 지정하고 지급은 그 사람에게만).
- 대시보드의 [Action Required] 배너에서 입력하고 전자 서명해 제출한다. 위증 책임이 있는 진술이다.
- 서류 누락 시 지급은 막히지만 결제 수금은 계속된다. 제출 후 영업일 2일 안에 풀릴 수 있다.
- 1099-K: 미국 계정(또는 W-9 제출)이고 전년도 총액 $20,000 초과 **그리고** 거래 200건 초과면 발급. Stripe Express 에서 전달. 신고는 1월 시작, 1월 말~3월 도착. 1099-K 에는 거래액, 수수료, VAT, 제휴 커미션, 환불이 섞여 지급액과 맞지 않는다. PayPal·Wise 를 쓰면 그쪽에서도 1099 를 낼 수 있다(Wise 는 이 FAQ 에만 언급됨).
- 정보 수정은 Stripe Express 에서 하며 페이지에는 "2025년 12월 중순까지" 라는 지난 기한이 남아 있다.

출처: D/payments/sales-tax-vat, D/products/tax-categories, D/checkout/prefilled-checkout-fields, D/online-store/customer-portal, D/tax-forms, D/tax-forms/w8-w9-forms

## 8. 판매 통화와 결제 수단

- 표시·판매 통화는 페이지에 "130개" 라고 적혀 있고 목록에는 131개 코드가 있다. 결제는 실시간 중간시장환율로 USD 처리. 스토어 통화는 대시보드·결제·영수증에 쓴다(Settings » General).
- 코드 131개: AED, AFN, ALL, AMD, ANG, AOA, ARS, AUD, AWG, AZN, BAM, BBD, BDT, BGN, BIF, BMD, BND, BOB, BRL, BSD, BWP, BZD, CAD, CDF, CHF, CLP, CNY, COP, CRC, CVE, CZK, DJF, DKK, DOP, DZD, EGP, ETB, EUR, FJD, FKP, GBP, GEL, GIP, GMD, GNF, GTQ, GYD, HKD, HNL, HTG, HUF, IDR, ILS, INR, ISK, JMD, JPY, KES, KGS, KHR, KMF, KRW, KYD, KZT, LAK, LBP, LKR, LRD, LSL, MAD, MDL, MGA, MKD, MMK, MNT, MOP, MUR, MVR, MWK, MXN, MYR, MZN, NAD, NGN, NIO, NOK, NPR, NZD, PAB, PEN, PGK, PHP, PKR, PLN, PYG, QAR, RON, RSD, RWF, SAR, SBD, SCR, SEK, SGD, SHP, SLL, SOS, SRD, SZL, THB, TJS, TOP, TRY, TTD, TWD, TZS, UAH, UGX, USD, UYU, UZS, VND, VUV, WST, XAF, XCD, XOF, XPF, YER, ZAR, ZMW
- 결제 수단: 카드(Visa, Mastercard, Amex, Discover, Diners Club, JCB, China UnionPay), PayPal, Apple Pay(Safari 만), Google Pay(Chrome 만), Alipay, WeChat Pay, Cash App Pay, 계좌 인출(ACH 등). 기기·지역에 따라 자동 노출.
- **구독은 카드, Apple Pay, Google Pay, PayPal 만** 지원한다.

출처: D/payments/currencies, D/checkout/payment-methods

## 9. 환불과 차지백

- 환불 정책은 판매자가 정한다. 대시보드에서 언제든 전액·부분 환불. 고객 명세서 반영은 최대 10일.
- 환불액에서 플랫폼 수수료를 뺀 금액이 다음 지급에서 차감된다. 수수료가 판매자에게 돌아오는지 여부의 정확한 계산은 `미확인`.
- Lemon Squeezy 는 차지백 방지를 위해 **구매 60일 이내** 건을 재량으로 환불할 권리를 가진다. "환불 불가" 정책이어도 고객은 차지백을 낼 수 있다.
- 차지백은 대체로 Lemon Squeezy 가 처리한다. 대부분 판매자를 대신해 전액 환불하고, 환불액(플랫폼 수수료 제외)과 **분쟁 수수료 $15** 를 다음 지급에서 뺀다. 증빙을 결제사에 내지만 판정은 결제사 몫. 차지백이 많으면 계정 정지 가능.
- 주요 원인: 도난 카드, 청구 내역을 못 알아봄, 상품 미수령 주장.

출처: D/payments/refunds-chargebacks, D/orders/refund-order

## 10. 상품과 가격 모델

### 상품
- 필수 정보: 이름, 가격, 파일. 상품·옵션 수 무제한.
- 이미지 최대 10장(10MB 이하, 4:3 권장). 파일 개수 무제한, 합계 최대 5GB, 형식 제한 없음. 외부 링크 최대 3개.
- 파일·링크를 바꾸면 기존 구매자도 새 것만 받는다. 지우면 기존 구매자도 못 받으므로 끄기를 권한다. 파일에 버전 번호를 붙일 수 있다(라이선스 키·WordPress 업데이트용).
- 상태: 초안, 게시. 스토어 노출 여부를 따로 켠다. 판매 채널(sales channel) 지정 가능.
- 옵션(variant): 옵션마다 이름, 설명, 가격, 파일, 라이선스 설정. 끄면 신규 구매만 막고 기존 구매자는 계속 접근. 결제창에서 옵션 목록을 고를 수 있고 API 로 노출 옵션을 제한할 수 있다.

### 가격 유형
| 유형 | 내용 |
|---|---|
| 단건 결제 | 1회 고정가. 모든 결제 수단 |
| 구독 | 일·주·월·연 주기 |
| 원하는 만큼(PWYW) | 최저가와 권장가. 최저가 미만 불가, 모든 결제 수단 |
| 무료(리드 마그넷) | 이메일을 받고 무료 제공. 가격 조정 불가, 주문 목록에 남음 |

### 가격 모델(옵션 단위)
| 모델 | 대상 | 계산 |
|---|---|---|
| 표준 | 단건, 구독 | 단가 x 수량. 예: $9.99 x 3 = $29.97 |
| 패키지 | 단건, 구독 | 묶음 단위 올림. 예: 100 크레딧 $10, 수량 120 이면 $20 |
| 볼륨 | 구독만 | 수량이 속한 구간의 단가를 전체에 적용. 예: 5석까지 $5, 이상 $4, 8석이면 $32 |
| 누진(graduated) | 구독만 | 구간별로 다른 단가를 합산, 구간마다 고정 수수료 가능. 예: $5 + 50x$3 + 50x$2 + 80x$1 = $335 |

- 수량은 공유 옵션이나 `?quantity=` 로 지정.
- 설치비(setup fee): 구독 전용, 시작 때 1회 추가. 체험·사용량 과금 상품에도 가능. 예: 월 $10 + 설치비 $15 = 첫 결제 $25.
- 구독 가격 변경은 기존 구독에 적용되지 않는다. 바꾸려면 플랜(옵션)을 변경한다.

### 사용량 과금
- 구독의 네 가지 모델 모두에서 켤 수 있다. 사용량을 API(usage records)로 보고하면 다음 갱신일에 후불 청구.
- 집계 방식: 기간 합계 / 기간 내 최신값(없으면 0) / 전체 최신값(이전 기간 포함) / 기간 최대값(없으면 0).
- 체크아웃에서는 설치비가 없으면 0원이고 버튼이 "Create subscription" 으로 바뀐다. 결제창 수량은 무시된다.
- 수량 기반(선불) 과금은 API 로 구독 수량을 바꾸면 다음 갱신부터 반영된다.

### 무료 체험
- 모든 구독 상품에서 가능. 길이는 일·주·월·연 단위로 지정. 체험 동안 전체 접근.

### 할인 코드
- 정률 또는 정액. 전체 또는 특정 상품. 시작일, 만료일, 사용 횟수 제한, "매월 적용" 옵션. API 로도 관리.

출처: D/products, D/products/adding-products, D/products/variants, D/products/single-payment, D/products/pay-what-you-want, D/products/lead-magnets, D/products/pricing-models, D/products/usage-based-billing, D/products/free-trials, D/products/managing-file-versions, D/checkout/setting-a-quantity, D/orders/creating-discount-codes

## 11. 체크아웃

### 방식
- 호스팅 결제 페이지(링크 공유) 또는 오버레이(사이트 위 팝업). API 로 맞춤 결제 링크도 만든다.
- 링크 형식: `https://[STORE].lemonsqueezy.com/checkout/buy/[VARIANT_ID]`. 열면 1회용 `cart` 주소로 바뀌며 cart 주소는 공유하면 안 된다.
- 켜고 끌 수 있는 것: 로고, 상품 이미지, 설명, 이름 칸, 할인 코드 칸.

### 미리 채우기와 커스텀 데이터
- 파라미터: `checkout[email]`, `checkout[name]`, `checkout[billing_address][country]`(ISO 3166-1 alpha-2), `[state]`, `[zip]`, `checkout[tax_number]`, `checkout[discount_code]`. API 는 `checkout_data`.
- 커스텀 데이터 `checkout[custom][키]=값` (API 는 `checkout_data.custom`). 주문, 구독, 라이선스 키 웹훅의 `meta.custom_data` 로 돌아온다.

### 결제 후
- 확인 모달(제목, 메시지, 버튼 문구·링크)과 영수증 메일(버튼, 링크, 감사 문구)을 상품별로 바꿀 수 있다.
- 링크 변수: `[license_key]`, `[order_id]`, `[order_identifier]`(UUID), `[email]`, `[name]`, `[total]`. 고객이 버튼을 안 누를 수 있으니 이행은 웹훅으로 한다.

### 언어
- 우선순위: API `checkout_options` 의 locale, 스토어 설정, 브라우저 언어.
- 지원(33): bg, hr, cs, da, nl, en, et, fil, fi, fr, de, el, hu, id, it, ja, ko, lv, lt, ms, mt, pl, pt, ro, ru, zh-CN, sk, sl, es, sv, th, tr, vi

### Lemon.js
- `https://app.lemonsqueezy.com/js/lemon.js` (2.3kB, 직접 호스팅하지 말 것). `.lemonsqueezy-button` 링크를 자동으로 오버레이로 연다. 늦게 그려지는 화면은 `window.createLemonSqueezy()` 로 다시 연결.
- 메서드: `LemonSqueezy.Setup({eventHandler})`, `Refresh()`, `Url.Open(url)`, `Url.Close()`, `Affiliate.GetID()`, `Affiliate.Build(url)`.
- 이벤트: `Checkout.Success`(data 에 주문 객체), `PaymentMethodUpdate.Mounted` / `.Closed` / `.Updated`.
- 결제 수단 변경 오버레이는 구독의 `urls.update_payment_method`(서명 링크, 6시간 유효)를 연다. 링크를 가진 누구나 바꿀 수 있으니 해당 고객에게만 준다.
- Next.js, React, Vue 용 삽입 예제와 TypeScript 선언 예제를 제공한다.

출처: D/checkout, D/checkout/hosted-checkout, D/checkout/checkout-overlay, D/checkout/passing-custom-data, D/checkout/prefilled-checkout-fields, D/checkout/customizing-confirmation-modal, D/checkout/customizing-receipt-emails, D/products/button-link-variables, D/products/sharing-products, D/online-store/customization, D/lemonjs, D/lemonjs/opening-overlays, D/lemonjs/handling-events, D/lemonjs/methods, D/lemonjs/using-with-frameworks-libraries

## 12. 구독과 결제 실패(dunning)

### 주기와 상태
- 주기: 일·주·월·연. 최대 1년(12개월, 52주, 365일).
- 상태: On trial, Active, Paused(수금 정지, 구독은 유효), Past due(갱신 실패, 재시도 중), Unpaid(재시도 모두 실패), Cancelled(기간 끝까지 유효), Expired(종료).
- 페이지 설명: Expired 를 제외한 모든 상태에서 접근을 유지해야 한다(모순 절 참고).

### 변경
- 대시보드·API 로 상품/옵션 변경, 취소. 비례 정산 3가지: 비례 정산 적용(기본), 비례 정산 + 즉시 청구(`invoice_immediately: true`), 비례 정산 없음(`disable_prorations: true`).

### 메일과 재시도(카드)
- 갱신 7일 전에 갱신 안내 메일.
- 결제 실패 시 **2주 동안 4번 재시도**. 실패할 때마다 고객에게 결제 정보 갱신 메일. 그동안 past due, 접근 유지.
- 마지막 실패 후 unpaid, 접근 상실, dunning 시작. 결제 정보 갱신·재활성 링크가 든 메일을 여러 번 보낸다. 내용과 일정은 Recovery 설정에서 바꾼다. 일정 기간 뒤 자동 취소(재활성 불가) 또는 unpaid 로 유지(언제든 재활성)를 고른다. 재시도·dunning 일정의 일 단위 기본값은 `미확인`.

### PayPal 구독
- 5일마다 재시도, 청구 주기당 최대 2회. 실패액은 미납 잔액으로 다음 주기에 청구. 실패 주기 2회면 정지.
- 제약: 모든 변경은 고객이 PayPal 에서 승인해야 한다. 설치비가 있는 PayPal 구독에는 할인 불가, 사용량 과금 상품에는 PayPal 불가, 상품 변경 불가(옵션만), API 로 구독 수정 불가(Customer Portal 로 안내).

### 고객 화면
- Customer Portal(`https://[STORE].lemonsqueezy.com/billing`, 커스텀 도메인이면 `/billing`): 활성·만료 구독, 라이선스 키, 파일, 청구 내역, 상품 전환, 일시정지·재개, 취소·재개, 결제 수단 추가·변경·삭제(구독별 지정), 청구 정보·세금번호. 로그인은 매직 링크, 또는 API 의 서명 링크로 바로 진입. 노출 항목은 Design 설정에서 고른다.
- My Orders(`app.lemonsqueezy.com/my-orders`): 모든 스토어를 아우르는 전역 주문 화면. 이메일 매직 링크 로그인.

출처: D/products/subscriptions, D/online-store/recovery-dunning, D/orders/paypal-subscriptions, D/online-store/customer-portal, D/online-store/my-orders

## 13. 라이선스 키

- 상품·옵션에서 "Generate license keys" 를 켜면 구매자마다 고유 키가 생기고 영수증 메일과 My Orders 에 보인다.
- 비구독 상품: 유효 기간(license length)과 활성화 한도(activation limit)를 설정. 예: $9 에 1대, $19 옵션에 3대.
- 구독 상품: 유효 기간 설정이 없고 구독 수명에 따른다. 구독이 만료(취소 후 기간 종료 또는 재시도 불가한 결제 실패)될 때 키도 만료.
- `[license_key]` 변수로 결제 후 사이트에 넘길 수 있다.
- License API(별도 API): `https://api.lemonsqueezy.com`, 활성화·검증·비활성화. HTTPS 필수, `Accept: application/json`, POST 는 `application/x-www-form-urlencoded`. 분당 **60회** 제한.
  - 오류 코드 400, 404, 422. 메시지: license_key 없음(404), instance_id 가 키에 없음(404), 키 비활성(400), 만료(400), 구독이 past due·unpaid·incomplete(400, activate 만), 활성화 한도 도달(400, activate 만).
  - 키 상태: inactive(유효하나 활성화 없음), active, expired, disabled(대시보드에서 수동).
- WordPress 플러그인: 라이선스 키 + 파일 버전 번호로 프리미엄 플러그인·테마 자동 업데이트를 제공한다(업데이트 코드를 PHP 에 추가). 결제 버튼 블록과 오버레이도 지원.

출처: D/licensing, D/licensing/generating-license-keys, D/licensing/license-keys-subscriptions, D/licensing/license-api, D/wordpress, D/wordpress/adding-checkout-buttons, D/wordpress/theme-plugin-updates

## 14. 웹훅

### 설정과 전달
- 대시보드(Settings » Webhooks) 또는 API. 필요한 것: URL, 서명 비밀(6~40자), 이벤트 목록. 대시보드에서 최근 전송의 본문 확인·재전송 가능.
- POST, 본문은 JSON:API 객체. 헤더 `Content-Type: application/json`, `X-Event-Name`, `X-Signature`.
- 서명: 비밀로 본문 원문을 HMAC-SHA256 해 16진수로 비교(시간 일정 비교 권장).
- 200 이 아니면 최대 2번 재시도(5초 뒤, 25초 뒤). 그 후 포기. HTTPS 면 인증서를 검증.
- 테스트·라이브 웹훅은 분리. `meta.event_name`, `meta.custom_data`.

### 이벤트 전체(21개)
| 이벤트 | 객체 | 시점 |
|---|---|---|
| order_created | Order | 주문 성공 |
| order_refunded | Order | 전액·부분 환불 |
| dispute_created | Order 또는 Subscription invoice | 고객 분쟁 제기 |
| dispute_resolved | Order 또는 Subscription invoice | 분쟁 종결(승패 무관) |
| customer_updated | Customer | 고객 정보 변경 |
| subscription_created | Subscription | 구독 생성(order_created 동반) |
| subscription_updated | Subscription | 구독 데이터 변경(포괄 이벤트) |
| subscription_cancelled | Subscription | 수동 취소, 다음 청구일까지 유예 |
| subscription_resumed | Subscription | 취소 후 재개 |
| subscription_expired | Subscription | 취소 구독 종료 또는 past_due 의 dunning 완료 |
| subscription_paused | Subscription | 수금 일시정지 |
| subscription_unpaused | Subscription | 수금 재개 |
| subscription_plan_changed | Subscription | 옵션·수량 변경(subscription item 갱신 API 로 바꾼 수량은 제외) |
| subscription_payment_success | Subscription invoice | 결제 성공 |
| subscription_payment_failed | Subscription invoice | 갱신 결제 실패 |
| subscription_payment_recovered | Subscription invoice | 실패 뒤 성공(success 동반) |
| subscription_payment_refunded | Subscription invoice | 구독 결제 환불 |
| subscription_migrated | Subscription | Stripe Managed Payments 로 이전. `meta.migration` 에 stripe_subscription_id, stripe_customer_id, stripe_account_id, migrated_at |
| license_key_created | License key | 새 주문에서 키 생성(order_created 동반) |
| license_key_updated | License key | 키 변경(활성화·비활성화 포함). 인스턴스는 미포함, API 로 조회 |
| affiliate_activated | Affiliate | 제휴자 활성화 |

- 최소 권장: 단건은 order_created. 구독은 subscription_created, subscription_payment_success, subscription_updated.
- 흐름 예: 최초 결제는 order_created, subscription_created, subscription_payment_success, (license_key_created). 갱신은 payment_success + updated. 실패는 payment_failed + updated 를 회차마다. 복구는 payment_success + payment_recovered + updated. 취소는 cancelled + updated, 만료는 expired + updated.
- 시뮬레이션(테스트 모드 주문·구독): subscription_created, updated, cancelled, resumed, expired, paused, unpaused, plan_changed, migrated(Stripe ID 는 null), order_created, order_refunded.
- 페이로드 특징: 금액은 센트, 결제 통화 금액과 `_usd` 금액을 함께 준다. 주문에는 `first_order_item`, 서명 영수증 URL. 구독에는 status, pause{mode, resumes_at}, billing_anchor, trial_ends_at, renews_at, ends_at, card_brand, card_last_four, payment_processor, first_subscription_item{price_id, quantity}, 서명 링크(update_payment_method, customer_portal), test_mode. 이전 완료 후 LS 구독은 expired.

출처: D/webhooks, D/webhooks/webhook-requests, D/webhooks/signing-requests, D/webhooks/event-types, D/webhooks/example-payloads, D/webhooks/simulate-webhook-events

## 15. 주문 관리

- 체크아웃 제출마다 주문 생성(단건, 구독, 리드 마그넷, PWYW).
- 영수증 재발송, PDF 청구서 생성(고객: My Orders·Portal, 판매자: 주문 메뉴·구독 청구 내역).
- 주문 CSV 내보내기는 스토어 소유자 메일로 온다. 열: identifier, order_number, product_name, variant_name, user_name, user_email, city, country, postal_code, card_brand, card_last_four, currency, currency_rate, subtotal, discount_total, tax, total(USD 센트), tax_name, tax_rate, tax_number, date_utc.

출처: D/orders, D/orders/resend-receipt, D/orders/generate-invoice, D/orders/exporting-orders

## 16. 제휴(affiliate) 프로그램

### 판매자 쪽
- 기본 활성. 신청 URL 을 공개하거나 Affiliate Hub 의 목록에 노출된다. 판매자가 직접 추가할 수 없고 제휴자가 신청한다. 신청 전에 Lemon Squeezy 가 제휴자를 먼저 심사한다.
- 자동 승인 켬/끔. 끄면 Pending 상태에서 수락·거절. 거절한 사람은 다시 신청 못 하며 거절 통지도 없다(뒤늦은 수락은 지원팀 경유).
- 기본 커미션(정률 또는 정액), 제휴자별·상품별 커미션, 추적 기간, 첫 번째 또는 마지막 클릭 우선, 추천 URL 을 내 도메인으로 변경.
- 홍보 자료(creatives): 텍스트·이미지 무제한, Active/Draft.
- 추천 상태를 수동 승인·검토·거절. 클릭·추천·지급 내역과 지급 청구서 PDF.
- 자체 사이트 추적: `window.lemonSqueezyAffiliateConfig = { store }` 와 `https://lmsqueezy.com/affiliate.js`(3.5kB), 디버그 모드. 직접 만드는 결제 링크는 `?aff_ref=` 또는 Build 메서드로 붙인다. 파라미터는 `?aff=1234`.

### 제휴자 쪽
- `affiliates.lemonsqueezy.com` 에서 프로필 제출, 승인 후 프로그램 신청(여러 개 가능). 지급 지원 국가여야 한다.
- Hub 에서 Programs, Clicks, Referrals, Payouts, Creatives, Settings(은행 또는 PayPal).
- 추천 기본 유효 기간 30일(프로그램마다 설정).
- 추천 상태: Accepted(기본), In Review(판매자 검토 또는 미해결 분쟁, 지급 보류), Pending(지급 생성됨), Paid, Rejected, Void(주문 환불).
- 지급: 매월 1일·15일에 승인 추천으로 지급 건 생성, 커미션 30일 보류, 14일·28일 지급. 최소 지급액 기본 $10(판매자가 조정). 통화 USD.

출처: D/affiliates, D/affiliates-for-merchants (및 하위 getting-set-up, adding-affiliates, creatives, getting-referrals, managing-affiliates-and-referrals, payouts, the-affiliate-experience, fees), D/affiliates-for-affiliates (becoming-an-affiliate, affiliate-hub, generating-referrals, payouts, fees)

## 17. 이메일

- 거래 메일: 영수증, 장바구니 이탈, 갱신 안내, 결제 실패·dunning.
- 마케팅 메일(별도 유료 요금제, 스토어 승인 필요. 설문 제출 후 보통 영업일 1~2일).
- 브로드캐스트: 제목, 발신자, 세그먼트, 블록 편집기(제목, 목록, 이미지, 버튼), PC·모바일 미리보기, 테스트 발송, 예약.
- 구독자: 수동 추가, 가입 폼, 구매자 자동 추가. 주소 자동 검증, 점수 낮으면 invalid 로 제외. CSV 가져오기(`name,email` 헤더 필수, 개수 제한 없으나 요금제 초과 시 자동 업그레이드), 내보내기(링크를 메일로 전달).
- 상태: invalid_email, requires_verification(이중 확인 대기), subscribed, unsubscribed, bounced, archived.
- 세그먼트: All Subscribers 기본, 반복 구매·상품별 세그먼트 자동. 보관(archive)하면 메일 중단.
- 발송 한도: 요금제 구독자 한도의 **10배**/월. 예: 5,000명이면 50,000통.
- 보고서: 수신자, 열람, 클릭, 수신 거부, 반송·스팸.
- 가입 폼: `https://[STORE].lemonsqueezy.com/email-subscribe/external` 에 POST(email 필수, name 선택).
- 연동: ConvertKit, Mailchimp(신규 고객만, 한 방향), Zapier(라이브 모드만, 트리거: 주문 생성·환불, 구독 생성·갱신·취소·재개·만료·일시정지·해제, 결제 실패·성공·복구, 라이선스 키 생성·갱신). 외부: Fernand, Framer, ParityDeals.

출처: D/email (및 하위 approval, broadcasts, email-editor, subscribers, segments, reports, sending-limits, importing-subscribers, exporting-subscribers, signup-forms), D/integrations (convertkit, mailchimp, zapier, external)

## 18. 온라인 스토어, 도메인, 분석

### 스토어프론트
- 기본 꺼짐. Design 에서 켠다. `[store].lemonsqueezy.com` 을 임의 URL 로 리다이렉트할 수도 있다.
- 헤더, 로고, 이름, 설명, 이메일 수신 동의, 썸네일 크기, 상품 설명. 테마와 버튼 색, 페이지(스토어, 체크아웃, 오버레이, 포털, 메일)별 색 덮어쓰기.

### 장바구니 이탈
- 3일 동안 3통을 자동 발송, "다시 알리지 않기" 링크. Settings » Recovery 에서 끈다. 생성 1주 미만 스토어는 보내지 않는다. 회수 매출에 5%.

### 커스텀 도메인
- 이미 가진 도메인만. A 레코드 하나만 있어야 한다(A·AAAA 중복 불가). 반영에 최대 48시간. 상품 공유 URL, API 체크아웃 URL, 스토어·상품·구독·고객 객체의 URL, 제휴 URL 에 적용.

### 분석
- Google Analytics, Meta Pixel 을 스토어와 체크아웃(호스팅·오버레이)에 붙인다. 오버레이는 사이트 자체에도 GA 설치 필요.
- GA 이벤트: view_item_list, select_item, view_item, view_cart, apply_discount, remove_discount, add_payment_info, purchase. Meta: PageView, ViewContent, InitiateCheckout, AddToCart, ApplyDiscount, RemoveDiscount, AddPaymentInfo, Purchase.

### 계정 청구
- Settings » Billing 은 이메일 요금제의 결제 수단·청구서, 요금제 변경은 Settings » Plans. 스토어만 쓰면 별도 청구 관리가 필요 없다.

출처: D/online-store (및 하위 enabling-store, customization, abandoned-cart-emails, analytics), D/domains, D/domains/adding-a-custom-domain, D/your-account/manage-billing

## 19. 페이지 간 모순과 어긋남

| # | 내용 | 관련 페이지 |
|---|---|---|
| 1 | 장바구니 이탈 회수: recovery-dunning 은 "완전 무료" 라 하지만 abandoned-cart-emails 와 fees 는 회수 매출의 5% | D/online-store/recovery-dunning, D/online-store/abandoned-cart-emails, D/getting-started/fees |
| 2 | 접근 유지: subscriptions 는 Expired 외 모든 상태에서 접근 유지, recovery-dunning 은 unpaid 가 되면 접근 상실. License API 도 past due·unpaid 면 activate 거절인데 라이선스 페이지는 구독이 활성인 동안 키 유지라고만 함 | D/products/subscriptions, D/online-store/recovery-dunning, D/licensing/license-api |
| 3 | 재확인 미이행: 본문은 지급 중지, FAQ 는 지급과 수금 모두 중지 및 계정 비활성화 | D/getting-started/verify-your-identity |
| 4 | 제휴 추적: "쿠키가 필요 없다" 대 "추적 기간은 방문자 브라우저에 쿠키를 저장하는 기간" | D/affiliates-for-affiliates/generating-referrals, D/affiliates-for-merchants/getting-set-up |
| 5 | Lemon.js 메서드 이름: `Affiliate.GetID`/`Affiliate.Build` 대 `Url.Build`/`Affiliate.GetId` | D/lemonjs/methods, D/affiliates-for-merchants/getting-referrals |
| 6 | 세금 포함가 예시 수수료 $1.56 은 같은 공식($0.50 + 5% x $15 + 1.5% x $15)으로는 $1.475. 어느 쪽이 맞는지 `미확인` | D/payments/sales-tax-vat |
| 7 | 지급은 월 2회인데, 최소액 미달 설명은 "매주" 이월이라 적음 | D/getting-started/getting-paid |
| 8 | 통화 수: "130" 대 목록 131개 | D/payments/currencies |
| 9 | 결제 불가 국가에 북한이 두 이름으로 중복 | D/getting-started/supported-countries |
| 10 | 1099-K 기준: "$20,000 초과와 200건 초과" 대 Stripe Express 설명의 "$20,000 이상과 200건" | D/tax-forms |
| 11 | 비미국인 서류: W-8 / W-8B / "W-8 또는 W-9" 표기가 섞임 | D/tax-forms, D/tax-forms/w8-w9-forms |
| 12 | 수량 지정: "네 가지 모델 모두 단건·구독" 이라 하나 볼륨·누진은 구독 전용(실질 모순이라기보다 부정확한 표현) | D/checkout/setting-a-quantity, D/products/pricing-models |
| 13 | 예시 페이로드의 `card_last_four` 가 5자리("42424") | D/webhooks/example-payloads |

## 20. 우리 MoR 설계에서 따로 정해야 할 것 (문서에 없음)

- 환불 시 플랫폼 수수료 반환 여부의 정확한 계산.
- 예비금(reserve)·담보, 지급 보류 조건의 상세.
- dunning 메일 일정과 자동 취소 기본 기간.
- 이메일 요금제 가격, 맞춤 가격 조건.
- 세금 분류별 국가 세율 처리 방식, 인보이스 법정 기재 사항.
- 개인정보·약관·DPA 내용(이번 도움말 범위 밖).

## 부록: 확인한 파일

도움말 목록의 110개 글 파일을 모두 읽었고, 목록 밖에서 License API 개요(D/licensing/license-api)를 추가로 읽었다. 첫 화면과 도움말 색인 페이지(https://docs.lemonsqueezy.com, D, D/products, D/payments, D/orders, D/checkout, D/email, D/online-store, D/integrations 등)는 링크 모음이라 별도 내용이 적다.
