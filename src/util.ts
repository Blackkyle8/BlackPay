import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')
export const secret = (prefix: string): string => `${prefix}_${randomBytes(24).toString('base64url')}`

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`
}

export function checkPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'))
}

/** An error whose message is safe to show to the caller. */
export class AppError extends Error {
  code: string
  status: number
  constructor(code: string, message: string, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

export const dollars = (cents: number): string => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`
