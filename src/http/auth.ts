import { resetPassword, sendReset, verifyEmail } from '../core/recovery.ts'
import { html, page } from './html.ts'
import { form, htmlResponse, limit, type Route } from './kit.ts'

export const authRoutes: Route[] = [
  ['GET', /^\/verify\/([\w-]+)$/, async (req) => {
    await verifyEmail(req.ctx.db, req.params[0])
    return htmlResponse(page('메일을 확인했어요', html`<p><a href="/dashboard">이어서 하기</a></p>`))
  }],
  ['GET', /^\/forgot$/, async () => htmlResponse(page('비밀번호 찾기', html`<form method="post">
<label for="email">메일</label><input id="email" name="email" type="email" required><button>링크 받기</button></form>`))],
  ['POST', /^\/forgot$/, async (req) => {
    const email = (form(req).email ?? '').trim().toLowerCase()
    limit(`forgot:${req.ip}`)
    limit(`forgot-mail:${email}`, 3, 3_600_000)
    await sendReset(req.ctx.db, email, req.config.publicUrl)
    return htmlResponse(page('메일을 확인해 주세요', html`<p>가입한 메일이면 링크를 보냈어요.</p>`))
  }],
  ['GET', /^\/reset\/([\w-]+)$/, async () => htmlResponse(page('비밀번호 다시 정하기', html`<form method="post">
<label for="password">새 비밀번호 (10자 이상)</label><input id="password" name="password" type="password" required minlength="10" autocomplete="new-password">
<button>저장하기</button></form>`))],
  ['POST', /^\/reset\/([\w-]+)$/, async (req) => {
    limit(`reset:${req.ip}`)
    await resetPassword(req.ctx.db, req.params[0], form(req).password ?? '')
    return htmlResponse(page('바꿨어요', html`<p><a href="/login">새 비밀번호로 로그인하기</a></p>`))
  }],
]
