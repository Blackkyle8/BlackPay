import { createHmac } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { rows, type Db, type Tx } from '../db.ts'
import { AppError } from '../util.ts'

const BACKOFF_MINUTES = [1, 5, 30, 120, 360, 1440]

const blocked = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const)
  blocked.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['::ffff:0:0', 96]] as const)
  blocked.addSubnet(net, bits, 'ipv6')

/** Only public https addresses, so a webhook cannot reach our own network. */
export async function assertPublicUrl(url: string): Promise<void> {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:') throw new AppError('bad_url', 'https 주소를 넣어 주세요')
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true })
  if (addresses.some((a) => blocked.check(a.address, a.family === 6 ? 'ipv6' : 'ipv4')))
    throw new AppError('bad_url', '공개된 주소를 넣어 주세요')
}

export const sign = (body: string, secret: string): string => createHmac('sha256', secret).update(body).digest('hex')

export async function enqueue(tx: Tx, sellerId: string, event: string, data: unknown) {
  const body = JSON.stringify({ meta: { event_name: event }, data })
  await tx.query(
    `insert into webhook_deliveries (endpoint_id, event, body)
     select id, $2, $3 from webhook_endpoints where seller_id = $1 and active`, [sellerId, event, body])
}

export interface Sender { (url: string, body: string, headers: Record<string, string>): Promise<number> }

export const httpSender: Sender = async (url, body, headers) => {
  await assertPublicUrl(url)
  const response = await fetch(url, { method: 'POST', body, headers, redirect: 'manual', signal: AbortSignal.timeout(10_000) })
  return response.status
}

export async function deliver(db: Db, send: Sender = httpSender, now = new Date()) {
  // Claiming moves next_attempt_at ahead, so a second worker does not send the same row.
  const due = await rows(db, `
    update webhook_deliveries d set next_attempt_at = $1::timestamptz + interval '5 minutes', attempts = attempts + 1
    from webhook_endpoints e
    where e.id = d.endpoint_id and d.id in (
      select id from webhook_deliveries where delivered_at is null and next_attempt_at <= $1
      order by next_attempt_at limit 20 for update skip locked)
    returning d.id, d.event, d.body, d.attempts, e.url, e.secret`, [now])
  for (const d of due) {
    let status = 0
    try {
      status = await send(d.url, d.body, { 'Content-Type': 'application/json', 'X-Event-Name': d.event, 'X-Signature': sign(d.body, d.secret) })
    } catch { /* recorded as status 0 and retried */ }
    const ok = status >= 200 && status < 300
    const wait = BACKOFF_MINUTES[d.attempts - 1]
    await db.query(`update webhook_deliveries set last_status = $2, delivered_at = $3, next_attempt_at = $4 where id = $1`,
      [d.id, status, ok ? now : null, ok || wait === undefined ? null : new Date(now.getTime() + wait * 60_000)])
  }
  return due.length
}
