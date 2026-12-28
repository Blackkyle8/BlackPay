# Lemon Squeezy API 참고 노트

우리 MoR(Merchant of Record) 결제 상품을 설계할 때 보는 참고 자료다. 공개 문서를 우리 말로 정리했다.

- 확인일: 2026-12-28
- 주의: 문서 페이지들은 Lemon Squeezy가 신규 가입을 받지 않으며 2027-03-31에 서비스를 종료한다고 안내한다. 새 연동 대상으로 삼지 말고 설계 참고로만 쓴다.
- 표기: 문서에서 확인하지 못했거나 서로 어긋나는 내용은 **미확인**으로 적었다.

## 1. 공통 규약

출처: https://docs.lemonsqueezy.com/api , https://docs.lemonsqueezy.com/api/getting-started/requests , https://docs.lemonsqueezy.com/api/getting-started/responses

### 기본
- 기준 주소 `https://api.lemonsqueezy.com`, 경로 접두어 `/v1`. HTTPS만 된다.
- REST + JSON:API 규격. 필수 헤더: `Accept: application/vnd.api+json`, `Content-Type: application/vnd.api+json`.
- 브라우저에서 Origin이 null인 환경(샌드박스 iframe 등)용 프록시: `https://api-cors-anywhere.lemonsqueezy.com`.

### 인증
- `Authorization: Bearer {api_key}`. 키는 계정 설정에서 만든다. 발급일부터 1년 유효.
- live 모드와 test 모드 키가 따로다. test 키는 test 스토어 데이터만 다룬다.
- 키의 권한 범위(scope) 나누기는 문서에 없다(**미확인**).

### 버전 정책
- 주 버전만 경로에 둔다. 호환을 깨면 새 주 버전을 낸다.
- 호환되는 변경으로 보는 것: 새 리소스, 선택 요청 파라미터 추가, 응답 속성 추가, 속성 순서 변경, 새 웹훅 이벤트.

### 요청 한도
- 분당 300회. 성공 응답에 `X-Ratelimit-Limit`, `X-Ratelimit-Remaining` 헤더. 초과하면 429.
- License API는 별도 한도(분당 60회, 8절).

### 페이지네이션
- 페이지 번호 방식: `page[number]`, `page[size]`(기본 10, 최소 1, 최대 100).
- 응답 `links.first/last/next/prev`. `next`가 없으면 마지막, `prev`가 없으면 첫 페이지.
- `meta.page`: `currentPage`, `from`, `lastPage`, `perPage`, `to`, `total`.

### 필터, 포함, 중첩
- 필터: `?filter[store_id]=1`, 여러 개 가능.
- 연관 객체 함께 받기: `?include=variants,store`. 결과는 최상위 `included`에 섞여 담긴다.
- 중첩 조회: `GET /v1/products/100/variants`. 각 객체의 `relationships.*.links.related/self`에 주소가 있다.

### 응답과 오류
- 객체는 `type`, `id`, `attributes`, (선택) `relationships`, `links`, `meta`.
- 4xx는 JSON:API `errors` 배열(`status`, `title`, `detail`). 5xx는 서버 쪽 문제.
- 오류 코드 문자열(기계가 읽는 분류값), 멱등 키, 재시도 규칙은 문서에 없다(**미확인**).

### 값 형식
- 금액은 정수 센트. 주문류는 주문 통화 값, `_usd` 값, `_formatted` 문자열 세 벌을 준다.
- 시각은 ISO 8601. 대부분 `created_at/updated_at`이고, File과 User는 `createdAt/updatedAt`(일관성 없음).
- 대부분의 객체에 `test_mode` 불리언이 있다.

### SDK
- 공식: JavaScript `@lmsqueezy/lemonsqueezy.js`, Laravel `@lmsqueezy/laravel`. 그 밖의 언어는 커뮤니티 제작.

## 2. 조직과 상품 카탈로그

### Users
출처: https://docs.lemonsqueezy.com/api/users , https://docs.lemonsqueezy.com/api/users/retrieve-user
- `GET /v1/users/me`: 현재 키의 사용자. `meta.test_mode`로 키 모드를 알 수 있다.
- 속성: `name`, `email`, `color`, `avatar_url`, `has_custom_avatar`, `createdAt`, `updatedAt`.

### Stores
출처: https://docs.lemonsqueezy.com/api/stores , https://docs.lemonsqueezy.com/api/stores/list-all-stores , https://docs.lemonsqueezy.com/api/stores/retrieve-store
- `GET /v1/stores`(이름 오름차순), `GET /v1/stores/:id`. 생성, 수정 API는 없다.
- 속성: `name`, `slug`, `domain`, `url`(커스텀 도메인 가능), `avatar_url`, `plan`(예: `fresh`, `sweet`), `country`, `country_nicename`, `currency`, `total_sales`, `total_revenue`, `thirty_day_sales`, `thirty_day_revenue`.
- 관계: products, orders, subscriptions, discounts, license-keys, webhooks.
- 주의: 모든 것이 스토어에 속하고 요금은 스토어마다 따로 낸다. 매출 합계는 USD 센트.

### Products
출처: https://docs.lemonsqueezy.com/api/products , https://docs.lemonsqueezy.com/api/products/list-all-products , https://docs.lemonsqueezy.com/api/products/retrieve-product
- `GET /v1/products`(필터 `store_id`, 이름 오름차순), `GET /v1/products/:id`. API로는 읽기만 된다.
- 속성: `store_id`, `name`, `slug`, `description`(HTML), `status`, `status_formatted`, `thumb_url`(100px), `large_thumb_url`(1000px), `price`, `price_formatted`, `from_price`, `to_price`(변형이 여러 개일 때만, 아니면 null, 각각 `_formatted`), `pay_what_you_want`, `buy_now_url`.
- 상태: `draft`, `published`.
- 관계: store, variants.

### Variants
출처: https://docs.lemonsqueezy.com/api/variants , https://docs.lemonsqueezy.com/api/variants/list-all-variants , https://docs.lemonsqueezy.com/api/variants/retrieve-variant
- `GET /v1/variants`(필터 `product_id`, `status`, `sort` 순), `GET /v1/variants/:id`.
- 속성: `product_id`, `name`, `slug`, `description`, `has_license_keys`, `license_activation_limit`, `is_license_limit_unlimited`, `license_length_value`, `license_length_unit`(`days`/`months`/`years`), `is_license_length_unlimited`, `links`(`title`, `url`), `sort`, `status`, `status_formatted`.
- 상태: `pending`, `draft`, `published`.
- 폐기 예정(가격은 Price로 옮김, 호환용으로 남음): `price`, `is_subscription`, `interval`, `interval_count`, `has_free_trial`, `trial_interval`, `trial_interval_count`, `pay_what_you_want`, `min_price`, `suggested_price`.
- 관계: product, files, price-model.
- 주의: 상품에는 변형이 최소 하나 있다. 유일한 변형은 `pending` 상태의 기본 변형이고 결제창에 선택지로 안 보인다. 구독이면 라이선스 만료는 구독 상태를 따른다.

### Prices
출처: https://docs.lemonsqueezy.com/api/prices , https://docs.lemonsqueezy.com/api/prices/list-all-prices , https://docs.lemonsqueezy.com/api/prices/retrieve-price
- `GET /v1/prices`(필터 `variant_id`, 생성일 내림차순), `GET /v1/prices/:id`.
- 속성: `variant_id`, `category`(`one_time`, `subscription`, `lead_magnet`, `pwyw`), `scheme`(`standard`, `package`, `graduated`, `volume`), `usage_aggregation`(`sum`, `last_during_period`, `last_ever`, `max`, 사용량 과금이 아니면 null), `unit_price`, `unit_price_decimal`, `setup_fee_enabled`, `setup_fee`, `package_size`, `tiers`(`last_unit` 정수 또는 `inf`, `unit_price`, `unit_price_decimal`, `fixed_fee`), `renewal_interval_unit`(`day`/`week`/`month`/`year`), `renewal_interval_quantity`, `trial_interval_unit`, `trial_interval_quantity`, `min_price`, `suggested_price`(pwyw 전용), `tax_code`(`eservice`, `ebook`, `saas`).
- 주의: 가격을 바꾸면 새 Price 객체가 생기고 옛 것은 남는다(기존 구독의 가격 보존에 유용한 구조). 사용량 과금이면 `unit_price`는 null이고 `unit_price_decimal`을 쓴다. graduated, volume은 tiers가 기준이다.

### Files
출처: https://docs.lemonsqueezy.com/api/files , https://docs.lemonsqueezy.com/api/files/list-all-files , https://docs.lemonsqueezy.com/api/files/retrieve-file
- `GET /v1/files`(필터 `variant_id`), `GET /v1/files/:id`. 업로드 API는 없다.
- 속성: `variant_id`, `identifier`(UUID), `name`, `extension`, `download_url`, `size`(바이트), `size_formatted`, `version`, `sort`, `status`(`draft`, `published`), `createdAt`, `updatedAt`, `test_mode`.
- 주의: `download_url`은 서명 주소이고 1시간 뒤 만료, 파일당 IP당 하루 10회. test 모드 상품 파일은 내려받지 못한다.

## 3. 결제창과 고객

### Checkouts
출처: https://docs.lemonsqueezy.com/api/checkouts , https://docs.lemonsqueezy.com/api/checkouts/create-checkout , https://docs.lemonsqueezy.com/api/checkouts/list-all-checkouts , https://docs.lemonsqueezy.com/api/checkouts/retrieve-checkout
- `POST /v1/checkouts`, `GET /v1/checkouts`(필터 `store_id`, `variant_id`), `GET /v1/checkouts/:id`. id는 UUID. 수정, 삭제 API는 없다.
- 생성 시 관계 `store`, `variant` 지정.
- 속성: `store_id`, `variant_id`, `custom_price`(센트), `product_options`, `checkout_options`, `checkout_data`, `preview`, `expires_at`, `test_mode`, `url`(서명 주소).
  - `product_options`: `name`, `description`, `media`, `redirect_url`, `receipt_button_text`, `receipt_link_url`, `receipt_thank_you_note`, `enabled_variants`.
  - `checkout_options`: `embed`(오버레이), `media`, `logo`, `desc`, `discount`, `skip_trial`, `subscription_preview`, 색상류(`background_color`, `headings_color`, `primary_text_color`, `secondary_text_color`, `links_color`, `borders_color`, `checkbox_color`, `active_state_color`, `button_color`, `button_text_color`, `terms_privacy_color`), `locale`, `dark`(폐기).
  - `locale` 지원값: bg, hr, cs, da, nl, en, et, fil, fi, fr, de, el, hu, id, it, ja, ko, lv, lt, ms, mt, pl, pt, ro, ru, zh-CN, sk, sl, es, sv, th, tr, vi. 없으면 스토어 기본, 다음으로 브라우저 언어.
  - `checkout_data`: `email`, `name`, `billing_address.country`(ISO 3166-1 alpha-2), `billing_address.zip`, `tax_number`, `discount_code`, `custom`(임의 객체), `variant_quantities`(`variant_id`, `quantity`).
  - `preview=true`면 생성 응답에만 견적이 온다: `currency`, `currency_rate`, `subtotal`, `discount_total`, `tax`, `total`과 `_usd`, `_formatted`.
- 주의
  - `enabled_variants`를 비우면 상품의 모든 변형이 보이고 지정 변형이 강조만 된다.
  - 구독에서 `custom_price`는 모든 갱신에 적용되지만, 나중에 다른 변형(등급)으로 옮기면 새 변형 가격이 적용된다.
  - `checkout_data.custom`은 저장되어 주문, 구독, 라이선스 키 웹훅에 실린다(변경 이력 2023-03). 우리 사용자 id를 묶는 통로다.
  - 문서 예시의 preview formatted 값은 숫자와 맞지 않는다. 목록 조회 페이지의 curl 예시는 license-keys 주소를 쓴다(문서 오류).

### Customers
출처: https://docs.lemonsqueezy.com/api/customers , https://docs.lemonsqueezy.com/api/customers/create-customer , https://docs.lemonsqueezy.com/api/customers/list-all-customers , https://docs.lemonsqueezy.com/api/customers/retrieve-customer , https://docs.lemonsqueezy.com/api/customers/update-customer
- `POST /v1/customers`(`name`, `email`, 선택 `city`, `region`, `country`, 관계 store), `GET /v1/customers`(필터 `store_id`, `email`, 생성일 내림차순), `GET /v1/customers/:id`, `PATCH /v1/customers/:id`. 삭제 API는 없다.
- 속성: `store_id`, `name`, `email`, `status`, `city`, `region`, `country`, `total_revenue_currency`, `mrr`(둘 다 USD 센트), `status_formatted`, `country_formatted`, `*_formatted`, `urls.customer_portal`, `test_mode`.
- 상태(마케팅 이메일 상태): `subscribed`, `unsubscribed`, `archived`, `requires_verification`, `invalid_email`, `bounced`. API로 설정할 수 있는 값은 `archived`.
- 관계: store, affiliates, orders, subscriptions, license-keys.
- 주의: 첫 구매 때 자동으로 생긴다. `customer_portal`은 서명 주소로 6시간 유효, 구독 구매 이력이 없으면 null.

## 4. 주문과 환불, 인보이스

### Orders
출처: https://docs.lemonsqueezy.com/api/orders , https://docs.lemonsqueezy.com/api/orders/list-all-orders , https://docs.lemonsqueezy.com/api/orders/retrieve-order , https://docs.lemonsqueezy.com/api/orders/generate-order-invoice , https://docs.lemonsqueezy.com/api/orders/issue-refund
- `GET /v1/orders`(필터 `store_id`, `user_email`, `order_number`, 생성일 내림차순), `GET /v1/orders/:id`.
- `POST /v1/orders/:id/generate-invoice`: 쿼리 파라미터 `name`, `address`, `city`, `state`(US, CA 필수), `zip_code`, `country`, `notes`, `locale`. 응답 `meta.urls.download_invoice`. 문서는 주소 필드들이 곧 필수가 된다고 예고한다.
- `POST /v1/orders/:id/refund`: `attributes.amount`(센트)로 부분 환불, 없으면 전액. 갱신된 Order를 돌려준다.
- 속성: `store_id`, `customer_id`, `affiliate_id`, `referral_amount`, `identifier`(UUID), `order_number`(스토어별 일련번호), `user_name`, `user_email`, `currency`, `currency_rate`(USD면 1.0), `subtotal`, `setup_fee`, `discount_total`, `tax`, `total`, `refunded_amount`(각 `_usd`, `_formatted`), `tax_name`, `tax_rate`(퍼센트), `tax_inclusive`, `status`, `status_formatted`, `refunded`, `refunded_at`, `first_order_item`, `urls.receipt`(서명 주소), `test_mode`.
- 상태: `pending`, `failed`, `paid`, `refunded`, `partial_refund`, `fraudulent`.
- 관계: store, customer, affiliate, order-items, subscriptions, license-keys, discount-redemptions.
- 주의: `refunded`는 전액 환불일 때만 true. 환불 예시 응답은 100센트 부분 환불 뒤에도 `status`가 `paid`라서 `partial_refund` 정의와 어긋난다(**미확인**). `tax_rate`, `currency_rate`는 문자열로 온다.

### Order Items
출처: https://docs.lemonsqueezy.com/api/order-items , https://docs.lemonsqueezy.com/api/order-items/list-all-order-items , https://docs.lemonsqueezy.com/api/order-items/retrieve-order-item
- `GET /v1/order-items`(필터 `order_id`, `product_id`, `variant_id`), `GET /v1/order-items/:id`.
- 속성: `order_id`, `product_id`, `variant_id`, `product_name`, `variant_name`, `price`(주문 통화 센트, pwyw면 입력값), `quantity`.
- 관계: order, product, variant.

## 5. 구독

### Subscriptions
출처: https://docs.lemonsqueezy.com/api/subscriptions , https://docs.lemonsqueezy.com/api/subscriptions/list-all-subscriptions , https://docs.lemonsqueezy.com/api/subscriptions/retrieve-subscription , https://docs.lemonsqueezy.com/api/subscriptions/update-subscription , https://docs.lemonsqueezy.com/api/subscriptions/cancel-subscription
- `GET /v1/subscriptions`(필터 `store_id`, `order_id`, `order_item_id`, `product_id`, `variant_id`, `user_email`, `status`), `GET /v1/subscriptions/:id`, `PATCH /v1/subscriptions/:id`, `DELETE /v1/subscriptions/:id`(해지). 생성 API는 없다(결제창 구매로 생긴다).
- 속성: `store_id`, `customer_id`, `order_id`, `order_item_id`, `product_id`, `variant_id`, `product_name`, `variant_name`, `user_name`, `user_email`, `status`, `status_formatted`, `card_brand`(`visa`, `mastercard`, `amex`, `discover`, `jcb`, `diners`, `unionpay`, 카드가 아니면 빈 값), `card_last_four`, `payment_processor`(`stripe`, `paypal`), `pause`(`mode` = `void` 또는 `free`, `resumes_at`), `cancelled`, `trial_ends_at`, `billing_anchor`(결제일 1~31), `first_subscription_item`(체험 중이면 null일 수 있음), `urls`(`update_payment_method`, `customer_portal`, `customer_portal_update_subscription`), `renews_at`, `ends_at`, `test_mode`.
- 상태
  - `on_trial`: 체험 중.
  - `active`: 정상.
  - `paused`: 결제 수금 일시정지.
  - `past_due`: 갱신 결제 실패. 2주에 걸쳐 4번 재시도, 성공하면 `active`.
  - `unpaid`: 재시도 모두 실패. dunning을 켰으면 그 규칙에 따라 만료, 껐으면 `unpaid`에 머물고 접근 처리는 판매자가 정한다.
  - `cancelled`: 해지했지만 `ends_at`까지는 유효(유예 기간).
  - `expired`: 종료. 접근을 막아야 한다.
- 관계: store, customer, order, order-item, product, variant, subscription-items, subscription-invoices.
- PATCH 속성: `variant_id`(요금제 변경), `pause`(null이면 재개), `cancelled`(true 해지, `ends_at` 전이면 false로 되살림), `trial_ends_at`, `billing_anchor`, `invoice_immediately`, `disable_prorations`.
- 일할 계산
  - 요금제 변경은 기본적으로 다음 결제에 차액을 반영한다. 올리면 남은 기간의 새 요금을 더하고 옛 요금 미사용분을 뺀다. 내리면 크레딧을 다음 인보이스에 적용한다.
  - 결제 주기가 다른 변형, 무료와 유료 사이 전환, 체험 시작과 종료는 결제일이 바뀌거나 즉시 청구될 수 있다.
  - `disable_prorations`가 `invoice_immediately`보다 우선한다.
  - `billing_anchor`: 정수면 다음 해당 일까지 일할 계산된 유료 체험을 만들고 끝날 때 청구한다. 그 달에 날짜가 없으면 말일. null이나 0이면 오늘로 초기화하고 진행 중 체험이 사라진다.
- 주의
  - PayPal 구독은 PATCH가 반영되지 않는다. `urls.customer_portal_update_subscription`으로 고객을 보낸다(포털에서 변경 허용이 켜져 있어야 함).
  - 서명 주소는 6시간 유효. PayPal의 `update_payment_method`는 PayPal 자동결제 설정 링크이고 만료가 없다.
  - 해지 문서는 반환형을 subscription item이라고 적었지만 예시는 `subscriptions` 객체다(문서 오류).

### Subscription Items
출처: https://docs.lemonsqueezy.com/api/subscription-items , https://docs.lemonsqueezy.com/api/subscription-items/list-all-subscription-items , https://docs.lemonsqueezy.com/api/subscription-items/retrieve-subscription-item , https://docs.lemonsqueezy.com/api/subscription-items/update-subscription-item , https://docs.lemonsqueezy.com/api/subscription-items/retrieve-subscription-item-current-usage
- `GET /v1/subscription-items`(필터 `subscription_id`, `price_id`), `GET /v1/subscription-items/:id`, `PATCH /v1/subscription-items/:id`(`quantity`, `invoice_immediately`, `disable_prorations`), `GET /v1/subscription-items/:id/current-usage`.
- 속성: `subscription_id`, `price_id`, `quantity`(사용량 과금이면 0), `is_usage_based`.
- 관계: subscription, price, usage-records.
- current-usage의 `meta`: `period_start`, `period_end`, `quantity`, `interval_unit`, `interval_quantity`.
- 주의: 수량 변경은 수량 과금 전용이고 사용량 과금 항목에 PATCH하면 422. current-usage는 사용량 과금이 아니면 404.

### Usage Records
출처: https://docs.lemonsqueezy.com/api/usage-records , https://docs.lemonsqueezy.com/api/usage-records/create-usage-record , https://docs.lemonsqueezy.com/api/usage-records/list-all-usage-records , https://docs.lemonsqueezy.com/api/usage-records/retrieve-usage-record
- `POST /v1/usage-records`(`quantity`, `action`, 관계 subscription-item), 목록 `/v1/usage-records`(필터 `subscription_item_id`), 단건 `/v1/usage-records/:id`.
- 주의: 목록과 단건 페이지가 메서드를 POST라고 적었지만 curl 예시는 GET 형태다. GET이 맞아 보이나 **미확인**.
- `action`: `increment`(기본, 누적. 집계가 `sum`일 때만), `set`(총량 지정. `last_during_period`, `last_ever`용. `sum`에서는 더해진다).
- 속성: `subscription_item_id`, `quantity`, `action`. 멱등 키가 없어 중복 보고 방지는 호출자 몫이다(문서에 중복 방지 장치 언급 없음).

### Subscription Invoices
출처: https://docs.lemonsqueezy.com/api/subscription-invoices , https://docs.lemonsqueezy.com/api/subscription-invoices/list-all-subscription-invoices , https://docs.lemonsqueezy.com/api/subscription-invoices/retrieve-subscription-invoice , https://docs.lemonsqueezy.com/api/subscription-invoices/generate-subscription-invoice , https://docs.lemonsqueezy.com/api/subscription-invoices/issue-refund
- `GET /v1/subscription-invoices`(필터 `store_id`, `status`, `refunded`, `subscription_id`), `GET /v1/subscription-invoices/:id`, `POST .../:id/generate-invoice`(주문과 같은 파라미터), `POST .../:id/refund`(`amount` 선택).
- 속성: `store_id`, `subscription_id`, `customer_id`, `affiliate_id`, `referral_amount`, `user_name`, `user_email`, `billing_reason`(`initial`, `renewal`, `updated`), `card_brand`, `card_last_four`, `currency`, `currency_rate`, `status`, `refunded`, `refunded_at`, `subtotal`, `discount_total`, `tax`, `tax_inclusive`, `total`, `refunded_amount`(각 `_usd`, `_formatted`), `urls.invoice_url`(서명 PDF, 만료 없음, `pending`이면 null), `test_mode`.
- 상태: `pending`, `paid`, `void`, `refunded`, `partial_refund`.
- 관계: store, subscription, customer, affiliate.
- 주의: 목록 예시의 `filter[status]=past_due`는 상태 목록에 없는 값이다(**미확인**).

## 6. 할인과 제휴

### Discounts
출처: https://docs.lemonsqueezy.com/api/discounts , https://docs.lemonsqueezy.com/api/discounts/create-discount , https://docs.lemonsqueezy.com/api/discounts/list-all-discounts , https://docs.lemonsqueezy.com/api/discounts/retrieve-discount , https://docs.lemonsqueezy.com/api/discounts/delete-discount
- `POST /v1/discounts`, `GET /v1/discounts`(필터 `store_id`), `GET /v1/discounts/:id`, `DELETE /v1/discounts/:id`(204). 수정 API는 없다.
- 속성: `store_id`, `name`, `code`(대문자와 숫자 3~256자), `amount`, `amount_type`(`percent`, `fixed`), `is_limited_to_products`, `is_limited_redemptions`, `max_redemptions`, `starts_at`, `expires_at`, `duration`(`once` 기본, `repeating`, `forever`), `duration_in_months`(기본 1), `status`(`draft`, `published`), `test_mode`(생성 시 지정).
- 관계: store, variants(상품 제한일 때 필수), discount-redemptions.
- 주의: `fixed`의 amount는 센트, `percent`는 퍼센트. 연간 구독의 `repeating`은 연수 x 12로 넣는다. 일간, 주간 구독에는 반복 할인을 권하지 않는다. 목록 정렬 설명(내림차순)과 예시 링크(`sort=createdAt`)가 어긋난다.

### Discount Redemptions
출처: https://docs.lemonsqueezy.com/api/discount-redemptions , https://docs.lemonsqueezy.com/api/discount-redemptions/list-all-discount-redemptions , https://docs.lemonsqueezy.com/api/discount-redemptions/retrieve-discount-redemption
- `GET /v1/discount-redemptions`(필터 `discount_id`, `order_id`), `GET /v1/discount-redemptions/:id`.
- 속성: `discount_id`, `order_id`, `discount_name`, `discount_code`, `discount_amount`, `discount_amount_type`, `amount`(실제 깎인 금액, 주문 통화 센트).
- 관계: discount, order. 적용 시점 값을 복사해 보관한다.

### Affiliates
출처: https://docs.lemonsqueezy.com/api/affiliates/the-affiliate-object , https://docs.lemonsqueezy.com/api/affiliates/list-all-affiliates , https://docs.lemonsqueezy.com/api/affiliates/retrieve-affiliate
- `GET /v1/affiliates`(필터 `store_id`, `user_email`), `GET /v1/affiliates/:id`. 읽기 전용.
- 속성: `store_id`, `user_id`, `user_name`, `user_email`, `share_domain`, `status`(`active`, `pending`, `disabled`), `application_note`, `products`(JSON, 예시는 null), `total_earnings`, `unpaid_earnings`(센트).
- 관계: store, user. 제휴 프로그램에 신청하면 생긴다. 주문과 구독 인보이스에 `affiliate_id`, `referral_amount`가 붙는다. 승인, 정산(payout) API는 문서에 없다(**미확인**).

## 7. 라이선스 키(관리 API)

출처: https://docs.lemonsqueezy.com/api/license-keys , https://docs.lemonsqueezy.com/api/license-keys/list-all-license-keys , https://docs.lemonsqueezy.com/api/license-keys/retrieve-license-key , https://docs.lemonsqueezy.com/api/license-keys/update-license-key , https://docs.lemonsqueezy.com/api/license-key-instances , https://docs.lemonsqueezy.com/api/license-key-instances/list-all-license-key-instances , https://docs.lemonsqueezy.com/api/license-key-instances/retrieve-license-key-instance
- `GET /v1/license-keys`(필터 `store_id`, `order_id`, `order_item_id`, `product_id`, `status`), `GET /v1/license-keys/:id`, `PATCH /v1/license-keys/:id`(`activation_limit` null이면 무제한, `expires_at` null이면 영구, `disabled`).
- `GET /v1/license-key-instances`(필터 `license_key_id`), `GET /v1/license-key-instances/:id`.
- 키 속성: `store_id`, `customer_id`, `order_id`, `order_item_id`, `product_id`, `user_name`, `user_email`, `key`(전체 값이 그대로 반환됨), `key_short`(`XXXX-` + 뒤 12자), `activation_limit`(null 또는 0이면 무제한), `instances_count`, `disabled`, `status`, `status_formatted`, `expires_at`.
- 인스턴스 속성: `license_key_id`, `identifier`(UUID, License API의 `instance_id`), `name`.
- 상태: `inactive`, `active`, `expired`, `disabled`.
- 관계: store, customer, order, order-item, product, license-key-instances. 인스턴스는 license-key.
- 주의: `disabled`가 예시에서 0(정수)으로 온다. 키 수정 페이지의 응답 예시는 subscription-items 객체다(문서 오류). 인스턴스 목록 반환 설명에 License Key 객체라고 적혀 있다(문서 오류). 키 생성 API는 없다(구매 때 생성).

## 8. License API(앱에서 쓰는 검증 API)

출처: https://docs.lemonsqueezy.com/api/license-api , https://docs.lemonsqueezy.com/api/license-api/activate-license-key , https://docs.lemonsqueezy.com/api/license-api/validate-license-key , https://docs.lemonsqueezy.com/api/license-api/deactivate-license-key

- 관리 API와 별개다. `Accept: application/json`, 본문 `application/x-www-form-urlencoded`, 응답은 일반 JSON. 예시는 API 키 없이 호출한다(라이선스 키 자체가 자격).
- 한도 분당 60회.

| 엔드포인트 | 파라미터 | 성공 표시 |
|---|---|---|
| `POST /v1/licenses/activate` | `license_key`, `instance_name` (필수) | `activated`, `license_key`, `instance`, `meta` |
| `POST /v1/licenses/validate` | `license_key`, `instance_id`(선택) | `valid`, `license_key`, `instance`(없으면 null), `meta` |
| `POST /v1/licenses/deactivate` | `license_key`, `instance_id` (필수) | `deactivated`, `license_key`, `meta` |

- `license_key` 객체: `id`, `status`, `key`, `activation_limit`, `activation_usage`, `created_at`, `expires_at`.
- `instance`: `id`(UUID), `name`, `created_at`.
- `meta`: `store_id`, `order_id`, `order_item_id`, `product_id`, `product_name`, `variant_id`, `variant_name`, `customer_id`, `customer_name`, `customer_email`. 구독이면 현재 상품, 변형을 보여 준다.
- 오류: 본문 `error` 문자열, 상태코드 400(처리 실패), 404(없음), 422(필드 누락 또는 오류).

| error | 코드 | 언제 |
|---|---|---|
| `license_key not found.` | 404 | 키 없음 |
| `instance_id not found.` | 404 | 그 키의 인스턴스가 아님(deactivate, instance_id를 준 validate) |
| `This license key is disabled.` | 400 | 비활성화됨 |
| `This license key is expired.` | 400 | 만료 |
| `This license key's subscription is not active.` | 400 | 구독이 past_due, unpaid, incomplete (activate만) |
| `This license key has reached the activation limit.` | 400 | 활성화 한도 도달 (activate만) |

- 주의: 앱은 `meta`의 store, product, variant를 직접 대조해야 다른 상품의 키를 거를 수 있다(설계상 추론). 응답에 고객 이메일이 담긴다. 예시의 `activation_usage` 5와 `activation_limit` 1은 서로 맞지 않는 샘플 값이다.

## 9. Webhooks

출처: https://docs.lemonsqueezy.com/api/webhooks , https://docs.lemonsqueezy.com/api/webhooks/create-webhook , https://docs.lemonsqueezy.com/api/webhooks/list-all-webhooks , https://docs.lemonsqueezy.com/api/webhooks/retrieve-webhook , https://docs.lemonsqueezy.com/api/webhooks/update-webhook , https://docs.lemonsqueezy.com/api/webhooks/delete-webhook

- `POST /v1/webhooks`(`url`, `events`, `secret` 필수, `test_mode`, 관계 store), `GET /v1/webhooks`(필터 `store_id`), `GET /v1/webhooks/:id`, `PATCH /v1/webhooks/:id`, `DELETE /v1/webhooks/:id`(204).
- 속성: `store_id`, `url`, `events`, `last_sent_at`, `test_mode`.
- `secret`은 서명용이고 API 응답에 절대 나오지 않는다(대시보드에서만 확인).
- 이벤트 전체 목록, 서명 헤더와 검증 방법, 재시도 정책, 페이로드 형식은 받은 페이지에 없다(**미확인**, 문서의 별도 가이드 페이지 필요).
- 받은 페이지에서 확인된 이벤트 이름: `order_created`, `order_refunded`, `subscription_created`, `subscription_updated`, `subscription_expired`, `subscription_payment_success`(첫 결제와 갱신), `subscription_migrated`, `license_key_updated`, `affiliate_activated`, `customer_updated`.

## 10. include 활용

출처: https://docs.lemonsqueezy.com/guides/tutorials/api-related-resources

- 상품마다 변형을 따로 부르지 말고 `GET /v1/products?include=variants`로 한 번에 받아 요청 한도를 아낀다. `include=variants,store`처럼 여러 개 가능.
- 구독과 고객(`include=customer`), 구독과 인보이스(`include=subscription-invoices`)도 같은 방식이다.
- 문서 예시 두 곳은 설명은 구독 조회인데 주소가 `/v1/products/1?include=...`로 적혀 있다. `/v1/subscriptions` 계열이 맞아 보인다(**미확인**).

## 11. 변경 이력 요점

출처: https://docs.lemonsqueezy.com/api/getting-started/changelog

| 날짜 | 내용 |
|---|---|
| 2026-12-02 | 웹훅 `subscription_migrated` 추가(Stripe Managed Payments 이전 시 새 Stripe 구독과 연결) |
| 2026-07 | 주문, 구독 인보이스에 `affiliate_id`, `referral_amount`, 제휴 관계 추가 |
| 2026-02 | 웹훅 `customer_updated` |
| 2025-06 | 구독에 `payment_processor` |
| 2025-01 | Affiliates API, 웹훅 `affiliate_activated` |
| 2024-09 | 주문 상태 `fraudulent`, 주문과 구독 인보이스 환불 API, 결제창 색상 옵션(`dark` 폐기) |
| 2024-08 | `refunded_amount` 계열 추가, `refunded`는 전액 환불만 뜻함 |
| 2024-01 ~ 06 | 인보이스 생성 API, `setup_fee`, `tax_inclusive`, `unit_price_decimal`, `skip_trial`, 구독 `trial_ends_at`과 라이선스 `expires_at` 수정, Variant `links` |
| 2023 | 고객 생성/수정, 웹훅 API, 라이선스 키 수정, Price/Subscription item/Usage record(사용량 과금), Customer Portal 주소, `custom` 데이터 영구 저장 |
| 2022 | 구독 API와 Customers API 공개 |

- 이력에 "December 6th, 2024: OrderItem `quantity` 추가" 항목이 2023년 말 항목들 사이에 있어 연도는 **미확인**이다. Order Item 객체 페이지에는 `quantity`가 있다.
- Stripe Managed Payments로의 이전이 진행 중이고 서비스 종료(2027-03-31)와 함께 보면 이전 경로로 읽힌다(이전 절차 자체는 이 페이지들에 없음, **미확인**).

## 12. 우리 설계에 옮길 때 눈여겨볼 점 (우리 해석)

- 가격 객체를 불변으로 쌓고 새 가격은 새 행으로 만드는 구조.
- 주문 통화, USD, 표시 문자열을 모두 저장하고 환율을 거래 시점 값으로 고정.
- 구독 해지와 종료를 `cancelled`(유예)와 `expired`로 나누는 상태 모델.
- 관리 API(비밀 키, JSON:API)와 앱용 검증 API(라이선스 키만, 낮은 한도)를 분리.
- 빠진 것으로 보이는 부분(우리 상품에서 정해야 함): 멱등 키, 기계가 읽는 오류 코드, 키 권한 범위, 커서 페이지네이션, 정산(payout) 조회 API, 분쟁(chargeback) API.
