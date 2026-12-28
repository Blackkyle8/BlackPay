import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '../core/sales.ts'
import { AppError } from '../util.ts'

export interface Request {
  ctx: Context
  config: Config
  method: string
  url: URL
  params: string[]
  headers: IncomingMessage['headers']
  body: string
  cookies: Record<string, string>
  ip: string
}
export interface Config { publicUrl: string; stripePublishableKey?: string }
export interface Response { status: number; headers: Record<string, string>; body: string }
export type Route = [method: string, path: RegExp, run: (req: Request) => Promise<Response>]

export const htmlResponse = (body: string, status = 200): Response =>
  ({ status, headers: { 'Content-Type': 'text/html; charset=utf-8' }, body })
export const json = (value: unknown, status = 200): Response =>
  ({ status, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
export const redirect = (to: string, cookie?: string): Response =>
  ({ status: 303, headers: { Location: to, ...(cookie ? { 'Set-Cookie': cookie } : {}) }, body: '' })

export const form = (req: Request): Record<string, string> => Object.fromEntries(new URLSearchParams(req.body))

export async function readBody(message: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of message) {
    size += chunk.length
    if (size > 100_000) throw new AppError('too_large', '요청이 너무 커요', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function send(res: ServerResponse, response: Response, secure: boolean) {
  res.writeHead(response.status, {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    ...(secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    ...response.headers,
  })
  res.end(response.body)
}

const hits = new Map<string, { count: number; reset: number }>()
/** A small in-memory limit for sign-in and sign-up, per address. One process only. */
export function limit(key: string, max = 10, windowMs = 60_000) {
  const now = Date.now()
  if (hits.size > 10_000) hits.clear()
  const entry = hits.get(key)
  if (!entry || entry.reset < now) return void hits.set(key, { count: 1, reset: now + windowMs })
  if (++entry.count > max) throw new AppError('too_many', '잠시 뒤 다시 해 주세요', 429)
}
