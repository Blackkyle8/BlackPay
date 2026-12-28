import { randomBytes } from 'node:crypto'
import { one, rows, transaction, type Db } from '../db.ts'
import { AppError, checkPassword, hashPassword, secret, sha256 } from '../util.ts'
import { queueMail } from './mail.ts'
import { checkTotp } from './security.ts'

async function mailToken(db: Db, userId: string, kind: 'verify' | 'reset', minutes: number) {
  const token = secret(kind)
  await db.query(`insert into user_tokens (token_hash, user_id, kind, expires_at) values ($1,$2,$3, now() + make_interval(mins => $4))`,
    [sha256(token), userId, kind, minutes])
  return token
}

export async function sendVerification(db: Db, userId: string, publicUrl: string) {
  const user = (await one(db, 'select email from users where id = $1', [userId]))!
  const token = await mailToken(db, userId, 'verify', 24 * 60)
  await queueMail(db, user.email, '[BlackPay] 메일 주소를 확인해 주세요', `하루 동안 열 수 있어요.\n\n${publicUrl}/verify/${token}\n`)
}

/**
 * Needs the account's password as well as the mailed link, so that the owner of an
 * address cannot confirm an account someone else made with it.
 */
export async function verifyEmail(db: Db, token: string, password: string) {
  const found = await one(db, `select u.id, u.password_hash from user_tokens t join users u on u.id = t.user_id
    where t.token_hash = $1 and t.kind = 'verify' and t.expires_at > now()`, [sha256(token)])
  if (!found) throw new AppError('expired_link', '링크가 만료됐어요. 다시 받아 주세요', 410)
  if (!checkPassword(password, found.password_hash)) throw new AppError('bad_login', '비밀번호가 맞지 않아요', 401)
  await db.query('update users set email_verified = true where id = $1', [found.id])
  await db.query(`delete from user_tokens where user_id = $1 and kind = 'verify'`, [found.id])
}

/** Says nothing about whether the address has an account. */
export async function sendReset(db: Db, email: string, publicUrl: string) {
  const user = await one(db, 'select id, email from users where email = $1', [email.trim().toLowerCase()])
  if (!user) return
  const token = await mailToken(db, user.id, 'reset', 60)
  await queueMail(db, user.email, '[BlackPay] 비밀번호 다시 정하기', `한 시간 동안 열 수 있어요.\n\n${publicUrl}/reset/${token}\n`)
}

/**
 * Ends every session. Two-factor sign-in stays, except on an account whose address
 * was never confirmed: whoever made it may not own the mailbox.
 */
export async function resetPassword(db: Db, token: string, password: string, cutKeys: boolean) {
  if (password.length < 10) throw new AppError('weak_password', '비밀번호는 10자 이상으로 해 주세요')
  await transaction(db, async (tx) => {
    const found = await one(tx, `delete from user_tokens where token_hash = $1 and kind = 'reset' and expires_at > now() returning user_id`, [sha256(token)])
    if (!found) throw new AppError('expired_link', '링크가 만료됐어요. 다시 받아 주세요', 410)
    const user = (await one(tx, 'select email_verified from users where id = $1', [found.user_id]))!
    if (!user.email_verified) {
      await tx.query('update users set totp_enabled = false, totp_secret = null, totp_last_step = 0 where id = $1', [found.user_id])
      await tx.query('delete from recovery_codes where user_id = $1', [found.user_id])
    }
    // The link reached the mailbox, so the address is proven too.
    await tx.query('update users set password_hash = $2, email_verified = true where id = $1', [found.user_id, hashPassword(password)])
    await tx.query('delete from sessions where user_id = $1', [found.user_id])
    await tx.query('delete from user_tokens where user_id = $1', [found.user_id])
    if (cutKeys) {
      await tx.query('update api_keys set revoked_at = now() where revoked_at is null and seller_id in (select id from sellers where owner_id = $1)', [found.user_id])
      await tx.query('update webhook_endpoints set active = false where seller_id in (select id from sellers where owner_id = $1)', [found.user_id])
    }
  })
}

export async function changePassword(db: Db, userId: string, current: string, next: string, keepSession: string) {
  const user = (await one(db, 'select email, password_hash from users where id = $1', [userId]))!
  if (!checkPassword(current, user.password_hash)) throw new AppError('bad_login', '지금 비밀번호가 맞지 않아요', 401)
  if (next.length < 10) throw new AppError('weak_password', '비밀번호는 10자 이상으로 해 주세요')
  await db.query('update users set password_hash = $2 where id = $1', [userId, hashPassword(next)])
  await db.query('delete from sessions where user_id = $1 and token_hash <> $2', [userId, sha256(keepSession)])
  await db.query(`delete from user_tokens where user_id = $1 and kind = 'reset'`, [userId])
  await queueMail(db, user.email, '[BlackPay] 비밀번호가 바뀌었어요', '직접 바꾸지 않았다면 바로 알려 주세요.\n')
}

/** Ten one-time codes for when the authenticator is lost. Shown once. */
export async function newRecoveryCodes(db: Db, userId: string): Promise<string[]> {
  const codes = Array.from({ length: 10 }, () => randomBytes(8).toString('hex'))
  await transaction(db, async (tx) => {
    await tx.query('delete from recovery_codes where user_id = $1', [userId])
    for (const code of codes) await tx.query('insert into recovery_codes (user_id, code_hash) values ($1,$2)', [userId, sha256(code)])
  })
  return codes
}

/** Sign-in's second step: the six digits, or one recovery code. */
export async function checkSecondFactor(db: Db, userId: string, code: string) {
  const text = code.trim().toLowerCase()
  if (!/^[0-9a-f]{16}$/.test(text)) return checkTotp(db, userId, text)
  const used = await rows(db, 'delete from recovery_codes where user_id = $1 and code_hash = $2 returning 1', [userId, sha256(text)])
  if (!used.length) throw new AppError('bad_code', '복구 코드가 맞지 않아요', 401)
  const user = (await one(db, 'select email from users where id = $1', [userId]))!
  await queueMail(db, user.email, '[BlackPay] 복구 코드로 로그인했어요', '직접 한 것이 아니라면 바로 알려 주세요.\n')
}

/** An admin clears a lost second factor, after checking who is asking. Payouts wait three days again. */
export async function clearSecondFactor(db: Db, userId: string, actor: string, reason: string, now: Date) {
  if (!reason.trim()) throw new AppError('missing', '본인을 어떻게 확인했는지 적어 주세요')
  await transaction(db, async (tx) => {
    const user = await one(tx, 'update users set totp_enabled = false, totp_secret = null, totp_last_step = 0 where id::text = $1 returning id, email, is_admin', [userId])
    if (!user) throw new AppError('not_found', '사용자를 찾지 못했어요', 404)
    await tx.query('delete from recovery_codes where user_id = $1', [user.id])
    await tx.query('delete from sessions where user_id = $1', [user.id])
    await tx.query('update sellers set payout_account_changed_at = $2 where owner_id = $1 and payout_account is not null', [user.id, now])
    await tx.query(`insert into audit_log (actor, action, target, detail) values ($1,'2fa_cleared',$2,$3)`, [actor, user.id, reason.trim()])
    await queueMail(tx, user.email, '[BlackPay] 2차 인증을 껐어요', '요청하지 않았다면 바로 알려 주세요.\n')
  })
}
