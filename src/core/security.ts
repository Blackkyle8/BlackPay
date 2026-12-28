import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { one, type Db } from '../db.ts'
import { AppError } from '../util.ts'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export const newTotpSecret = (): string => [...randomBytes(32)].map((b) => ALPHABET[b & 31]).join('')

function fromBase32(text: string): Buffer {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('')
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))
}

/** RFC 6238 with the usual settings: SHA-1, six digits, 30 seconds. */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest()
  const offset = mac[mac.length - 1] & 15
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

const stepOf = (secret: string, code: string, now: number) => {
  const current = Math.floor(now / 30_000)
  return [current - 1, current, current + 1].find((step) => totpCode(secret, step) === code.trim())
}

/** Accepts the current code or its neighbour, and each time step only once. */
export async function checkTotp(db: Db, userId: string, code: string, now = Date.now()) {
  const user = (await one(db, 'select totp_secret from users where id = $1', [userId]))!
  const step = user.totp_secret && stepOf(user.totp_secret, code, now)
  if (!step) throw new AppError('bad_code', '인증 번호가 맞지 않아요', 401)
  const used = await one(db, 'update users set totp_last_step = $2 where id = $1 and totp_last_step < $2 returning id', [userId, step])
  if (!used) throw new AppError('used_code', '이미 쓴 번호예요. 다음 번호를 넣어 주세요', 401)
}

/** Turns 2FA on with the secret this session was shown, and signs out every other session. */
export async function enableTotp(db: Db, userId: string, sessionHash: string, code: string, now = Date.now()) {
  const session = (await one(db, 'select totp_pending from sessions where token_hash = $1', [sessionHash]))!
  const step = session.totp_pending && stepOf(session.totp_pending, code, now)
  if (!step) throw new AppError('bad_code', '인증 번호가 맞지 않아요', 401)
  await db.query('update users set totp_secret = $2, totp_enabled = true, totp_last_step = $3 where id = $1', [userId, session.totp_pending, step])
  await db.query('delete from sessions where user_id = $1 and token_hash <> $2', [userId, sessionHash])
  await db.query('update sessions set totp_pending = null where token_hash = $1', [sessionHash])
}

/** AES-256-GCM for bank details. `key` is 64 hex characters. */
export function seal(text: string, key: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv)
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), sealed].map((b) => b.toString('base64')).join('.')
}

export function open(sealed: string, key: string): string {
  const [iv, tag, data] = sealed.split('.').map((part) => Buffer.from(part, 'base64'))
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}
