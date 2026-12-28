/** HTML with every interpolated value escaped, except values made by html`` itself. */
export class Html {
  text: string
  constructor(text: string) { this.text = text }
}

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const show = (value: unknown): string =>
  value instanceof Html ? value.text
    : Array.isArray(value) ? value.map(show).join('')
      : value === null || value === undefined || value === false ? '' : escape(String(value))

export const html = (parts: TemplateStringsArray, ...values: unknown[]): Html =>
  new Html(parts.reduce((out, part, i) => out + show(values[i - 1]) + part))

const STYLE = `
:root{color-scheme:light dark;--bg:#f4f5f8;--card:#fff;--soft:#eceef3;--text:#14161c;--sub:#565b6b;--line:#e1e3ea;--main:#c44900;--fill:#ff7500;--ok:#1d6b45;--warn:#8a5a00;--bad:#a3261d}
@media(prefers-color-scheme:dark){:root{--bg:#07080d;--card:#10121a;--soft:#171a25;--text:#eef0f5;--sub:#9aa0b2;--line:#222634;--main:#ff7500;--ok:#6fbf95;--warn:#d9ab55;--bad:#e8867c}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 'Wanted Sans',Pretendard,system-ui,sans-serif;word-break:keep-all;overflow-wrap:anywhere;-webkit-font-smoothing:antialiased}
a{color:var(--main)}:focus-visible{outline:2px solid var(--main);outline-offset:2px}
h1{font-size:32px;line-height:1.3;letter-spacing:-.02em;margin:0 0 16px}
h2{font-size:20px;letter-spacing:-.01em;margin:32px 0 12px}
h3{font-size:16px;margin:0}
p{margin:8px 0}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;max-width:1120px;margin:0 auto;padding:12px 16px}
.brand{display:inline-flex;align-items:center;gap:8px;min-height:44px;font-weight:600;color:var(--text);text-decoration:none;white-space:nowrap}
.brand::before{content:'';width:16px;height:16px;border-radius:50%;background:var(--fill);box-shadow:inset 0 0 0 4px var(--fill),inset 0 0 0 8px var(--bg)}
.top nav{display:flex;flex-wrap:wrap;justify-content:flex-end}
.top nav a,.side a{display:flex;align-items:center;min-height:44px;padding:0 12px;border-radius:8px;color:var(--sub);text-decoration:none;white-space:nowrap}
.top nav a:hover,.side a:hover{background:var(--soft);color:var(--text)}
.shell{max-width:1120px;margin:0 auto;padding:0 16px 64px}
.app .shell{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
.side{display:flex;gap:4px;overflow-x:auto;padding-bottom:4px}
.side a[aria-current]{background:var(--soft);color:var(--text);font-weight:600}
.side form{margin:0}.side button{margin:0;background:none;color:var(--sub);font-weight:400;white-space:nowrap}
@media(min-width:900px){.app .shell{grid-template-columns:200px minmax(0,1fr);gap:32px}.side{flex-direction:column;overflow:visible;align-self:start;position:sticky;top:16px}}
.narrow main{max-width:520px;margin:24px auto}
main{min-width:0}
section,ul>li{background:var(--card);border-radius:16px;padding:16px;margin:0 0 8px}
ul{list-style:none;padding:0;margin:0}
ul.plain>li{background:none;padding:4px 0;margin:0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:8px;margin-bottom:8px}
.grid>*{margin:0}
.stat strong{display:block;font-size:32px;line-height:1.3;letter-spacing:-.02em;white-space:nowrap}
.row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.row form{margin:0}.row button,.row .btn{margin:0}
.tag{display:inline-block;padding:0 8px;border-radius:8px;background:var(--soft);color:var(--sub);font-size:13px;white-space:nowrap}
.tag.ok{color:var(--ok)}.tag.warn{color:var(--warn)}.tag.bad{color:var(--bad)}
.price{font-size:20px;font-weight:600;white-space:nowrap}
.total{font-size:32px;font-weight:600;white-space:nowrap}
.lines p{display:flex;justify-content:space-between;gap:12px}.lines p>:last-child{white-space:nowrap}
.sub{color:var(--sub);font-size:13px}
code{font:13px/1.6 'Commit Mono',ui-monospace,monospace;background:var(--soft);border-radius:4px;padding:2px 4px}
label{display:block;margin:12px 0 4px;color:var(--sub);font-size:13px}
input,select,textarea{width:100%;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text);font:inherit}
textarea{min-height:120px}
input[type=checkbox]{width:16px;min-height:16px;height:16px;margin:0 8px 0 0;accent-color:var(--fill)}
label.check{display:flex;align-items:center;min-height:44px;font-size:13px}
button,.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;margin-top:12px;border:0;border-radius:8px;background:var(--fill);color:#14161c;font:inherit;font-weight:600;text-decoration:none;cursor:pointer;white-space:nowrap}
button:hover,.btn:hover{filter:brightness(1.06)}
.quiet button,button.quiet,.btn.quiet{background:var(--soft);color:var(--text);font-weight:400}
.wide button,button.wide{width:100%}
.notice{background:var(--soft);border-radius:8px;padding:8px 12px;font-size:13px;color:var(--sub)}
.hero{padding:64px 0 32px;max-width:720px}.hero h1{font-size:32px}
@media(min-width:900px){.hero h1{font-size:56px;line-height:1.2}}
.big{font-size:32px;font-weight:600}
footer{max-width:1120px;margin:0 auto;padding:24px 16px;color:var(--sub);font-size:13px;display:flex;flex-wrap:wrap;gap:16px}
footer a{color:var(--sub);display:inline-flex;align-items:center;min-height:44px}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`

export interface PageOptions {
  /** Links of the signed-in side menu. With it the page is laid out as an app. */
  side?: Html
  /** Links in the top bar. */
  top?: Html
  script?: Html
  test?: boolean
  /** A full-width page that writes its own heading. */
  wide?: boolean
  brand?: { name: string; href: string }
}

export function page(title: string, body: Html, options: PageOptions = {}): string {
  const kind = options.side ? 'app' : options.wide ? 'wide' : 'narrow'
  const brand = options.brand ?? { name: 'BlackPay', href: '/' }
  return html`<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title} · BlackPay</title><style>${new Html(STYLE)}</style></head><body class="${kind}">
<header class="top"><a class="brand" href="${brand.href}">${brand.name}</a>${options.top ? html`<nav>${options.top}</nav>` : ''}</header>
<div class="shell">${options.side ? html`<nav class="side">${options.side}</nav>` : ''}<main>
${options.test ? html`<p class="notice">시험 모드예요. 실제 돈은 오가지 않아요.</p>` : ''}
${options.wide ? '' : html`<h1>${title}</h1>`}${body}</main></div>
<footer><a href="/terms">구매자 약관</a><a href="/seller-terms">판매자 계약</a><a href="/privacy">개인정보 처리</a><a href="/prohibited">팔 수 없는 상품</a><a href="/portal">내 주문 찾기</a></footer>${options.script}</body></html>`.text
}
