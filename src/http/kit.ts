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
  /** Set for a file upload, instead of `body`. */
  fields?: Record<string, string>
  file?: { name: string; bytes: Buffer }
  cookies: Record<string, string>
  ip: string
}
export interface Config {
  publicUrl: string
  stripePublishableKey?: string
  /** How many proxies in front of us add to X-Forwarded-For. 0 trusts none. */
  proxyHops?: number
  /** 64 hex characters; bank details are encrypted with it. */
  payoutKey: string
}
export interface Response { status: number; headers: Record<string, string>; body: string | Buffer }
export type Route = [method: string, path: RegExp, run: (req: Request) => Promise<Response>]

export const htmlResponse = (body: string, status = 200): Response =>
  ({ status, headers: { 'Content-Type': 'text/html; charset=utf-8' }, body })
export const json = (value: unknown, status = 200): Response =>
  ({ status, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
export const redirect = (to: string, cookie?: string): Response =>
  ({ status: 303, headers: { Location: to, ...(cookie ? { 'Set-Cookie': cookie } : {}) }, body: '' })

export const form = (req: Request): Record<string, string> => Object.fromEntries(new URLSearchParams(req.body))

async function readBytes(message: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of message) {
    size += chunk.length
    if (size > max) throw new AppError('too_large', '요청이 너무 커요', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export const readBody = async (message: IncomingMessage) => (await readBytes(message, 100_000)).toString('utf8')

/** A form with one file, read with the platform's own parser. */
export async function readUpload(message: IncomingMessage, max: number) {
  const bytes = await readBytes(message, max + 100_000)
  let data: FormData
  try {
    data = await new globalThis.Response(new Uint8Array(bytes), { headers: { 'content-type': message.headers['content-type'] ?? '' } }).formData()
  } catch {
    throw new AppError('bad_upload', '파일을 읽지 못했어요')
  }
  const fields: Record<string, string> = {}
  let file: { name: string; bytes: Buffer } | undefined
  for (const [name, value] of data) {
    if (typeof value === 'string') fields[name] = value
    else file = { name: value.name, bytes: Buffer.from(await value.arrayBuffer()) }
  }
  return { fields, file }
}

export const download = (name: string, data: Buffer): Response => ({
  status: 200, body: data,
  headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` },
})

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

/** The address the outermost trusted proxy saw; anything before it is the caller's own claim. */
export function clientIp(socket: string, forwarded: string | undefined, hops: number): string {
  if (!hops) return socket
  const chain = (forwarded ?? '').split(',').map((a) => a.trim()).filter(Boolean)
  return chain[chain.length - hops] ?? socket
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
