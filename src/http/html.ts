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
:root{color-scheme:light dark;--bg:#f4f5f8;--card:#fff;--text:#14161c;--sub:#5b6070;--line:#e2e4ea;--main:#c44900}
@media(prefers-color-scheme:dark){:root{--bg:#07080d;--card:#11131b;--text:#f0f1f5;--sub:#9aa0b0;--line:#232735;--main:#ff7500}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}
main{max-width:640px;margin:0 auto;padding:24px 16px}
nav{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:16px}
nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;color:var(--sub);text-decoration:none}
h1{font-size:20px}h2{font-size:16px;margin-top:32px}
section,li{background:var(--card);border-radius:12px;padding:16px;margin:8px 0}
ul{list-style:none;padding:0}
label{display:block;margin:12px 0 4px;color:var(--sub);font-size:13px}
input,select,textarea{width:100%;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text);font:inherit}
input[type=checkbox]{width:auto;min-height:0;margin-right:8px}
button{min-height:44px;padding:0 16px;margin-top:12px;border:0;border-radius:8px;background:#ff7500;color:#14161c;font:inherit;font-weight:600}
nav form button{margin:0;background:none;color:var(--sub);font-weight:400}
code{font-size:13px}.sub{color:var(--sub);font-size:13px}a{color:var(--main)}:focus-visible{outline:2px solid var(--main)}
`

export function page(title: string, body: Html, options: { nav?: Html; script?: Html; test?: boolean } = {}): string {
  return html`<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title} · BlackPay</title><style>${new Html(STYLE)}</style></head><body><main>
${options.test ? html`<p class="sub">시험 모드예요. 실제 돈은 오가지 않아요.</p>` : ''}
${options.nav}<h1>${title}</h1>${body}</main>${options.script}</body></html>`.text
}
