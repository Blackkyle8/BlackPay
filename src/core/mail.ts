import { rows, type Db, type Tx } from '../db.ts'

export interface Mailer { send(to: string, subject: string, body: string, key: string): Promise<void> }

/** Test mode only: the mail is printed, so links in it are visible in the server log. */
export const consoleMailer: Mailer = { async send(to, subject, body) { console.log(`mail to ${to}: ${subject}\n${body}`) } }

/** Resend over HTTPS. Not yet run against a real account. */
export function resendMailer(apiKey: string, from: string, fetcher: typeof fetch = fetch): Mailer {
  return {
    async send(to, subject, text, key) {
      const response = await fetcher('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ from, to, subject, text }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error(`mail refused: ${response.status}`)
    },
  }
}

/** Written in the same transaction as what it is about, sent afterwards. */
export async function queueMail(tx: Tx, to: string, subject: string, body: string) {
  await tx.query('insert into emails (recipient, subject, body) values ($1,$2,$3)', [to, subject, body])
}

export async function sendMail(db: Db, mailer: Mailer, now = new Date()) {
  const due = await rows(db, `update emails set attempts = attempts + 1, next_attempt_at = $1::timestamptz + make_interval(mins => 5 * (attempts + 1))
    where id in (select id from emails where sent_at is null and attempts < 8 and next_attempt_at <= $1 limit 20 for update skip locked)
    returning *`, [now])
  for (const m of due) {
    try {
      await mailer.send(m.recipient, m.subject, m.body, m.id)
      // The body can hold a sign-in link; it is not kept once sent.
      await db.query(`update emails set sent_at = $2, body = '' where id = $1`, [m.id, now])
    } catch (error) {
      console.error('mail failed', m.id, error)
    }
  }
  return due.length
}
