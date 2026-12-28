# Lemon Squeezy 레퍼런스 (확인일 2026-12-28)

우리 MoR(판매 대행) 서비스를 설계할 때 보는 자료다. **Lemon Squeezy 는 2027-03-31 에 결제를 중단하고 신규 가입을 이미 막았다**
(<https://www.lemonsqueezy.com/blog/saying-goodbye-to-lemon-squeezy>).

| 파일 | 내용 |
|---|---|
| [pricing.json](pricing.json) | 오너 지시(2026-12-28): 요금은 Lemon Squeezy 와 같게. **기준 값일 뿐 과금 코드에 연결돼 있지 않다** |
| [help.md](help.md) | 가입·심사, 수수료, 지급, 지원 국가, 금지 상품, 세금, 환불, 상품·구독, 웹훅 |
| [api.md](api.md) | 공개 API 와 License API |
| [guides-and-migration.md](guides-and-migration.md) | 개발 연동 흐름, Managed Payments 이전 조건과 일정 |
| [legal-and-company.md](legal-and-company.md) | 약관 구조와 우리 계약에 필요한 항목(법률 검토 아님) |

## 수집 범위

- `www.lemonsqueezy.com` 과 `docs.lemonsqueezy.com` 의 사이트맵·내부 링크 435개 주소를 열었고 363개가 열렸다(나머지는 404). 같은 내용의 중복을 뺀 글 페이지를 읽었다. UI 부품 문서(`/wedges`)는 결제와 무관해 정리하지 않았다.
- 원문 글은 저장하지 않았다(저작권). 우리 말 요약과 출처 주소, 그리고 [img/](img/) 의 캡처가 있다. `*.page.webp` 는 공개 페이지 전체 화면(위에서 9000px 까지), 번호가 붙은 `*-N.webp` 는 문서에 실린 서비스 화면이며 출처는 `img/manifest.json` 이다. 캡처는 내부 참고 전용이고 저작권은 Lemon Squeezy 에 있다. 로그인해야 보이는 대시보드는 찍지 않았고, 캡처를 하나하나 눈으로 확인하지는 않았다.
- 다시 찍기: `node docs/reference/refresh.mjs lemonsqueezy-`

## 우리 결제에 걸리는 일

- 우리 Lemon Squeezy 스토어는 한국 등록이다(2026-12-28 API 조회). Managed Payments 의 사업장 지원 국가에 한국은 없고 미국은 있다(guides-and-migration.md 1.1).
- BlackAll 과 One Server 의 달러 결제는 2027-03-31 전에 대체 수단이 필요하다. 이전에는 4~8주가 걸린다.
