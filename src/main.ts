import { buildPayouts } from './core/payouts.ts'
import { settlePendingRefunds } from './core/refunds.ts'
import { refundDuplicate } from './core/sales.ts'
import type { Context } from './core/sales.ts'
import { consoleMailer, resendMailer, sendMail } from './core/mail.ts'
import { noticeRenewals, renewDue } from './core/subscriptions.ts'
import { reportTax } from './core/tax.ts'
import { deliver } from './core/webhooks.ts'
import policy from '../config/policy.json' with { type: 'json' }
import { claimSchema, connect, rows, type Shared } from './db.ts'
import { seedDemo, seedOffers } from './demo.ts'
import { server } from './http/server.ts'
import { migrate } from './migrate.ts'
import { FakeProvider } from './providers/fake.ts'
import { StripeProvider } from './providers/stripe.ts'

function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

// Sharing another service's database: everything below lives in one schema of it.
const shared: Shared | undefined = process.env.DB_SCHEMA
  ? { schema: process.env.DB_SCHEMA, database: env('DB_NAME'), port: Number(process.env.DB_PORT) || undefined }
  : undefined
const db = connect(env(process.env.DB_URL_ENV ?? 'DATABASE_URL'), shared)
if (shared) await claimSchema(db, shared)
await migrate(db)
// The provider is named on purpose: a missing key must never fall back to test money.
const kind = env('PROVIDER')
if (kind !== 'fake' && kind !== 'stripe') throw new Error('PROVIDER is fake or stripe')
const provider = kind === 'fake' ? new FakeProvider() : new StripeProvider(env('STRIPE_SECRET_KEY'), env('STRIPE_WEBHOOK_SECRET'))
const ctx: Context = { db, provider, now: () => new Date(), publicUrl: process.env.PUBLIC_URL }
// Ready-made accounts to look around with, in test mode only.
if (kind === 'fake' && process.env.DEMO_PASSWORD) {
  await seedDemo(ctx, process.env.DEMO_PASSWORD)
  await seedOffers(ctx)
}
// Printed mail holds sign-in links, so it is for test mode only.
const mailKind = env('MAILER')
if (mailKind !== 'resend' && !(mailKind === 'console' && kind === 'fake')) throw new Error('MAILER is resend, or console in test mode')
const mailer = mailKind === 'console' ? consoleMailer : resendMailer(env('RESEND_API_KEY'), env('MAIL_FROM'))
const payoutKey = env('PAYOUT_KEY')
if (!/^[0-9a-f]{64}$/i.test(payoutKey)) throw new Error('PAYOUT_KEY is 64 hex characters')
const port = Number(process.env.PORT ?? 3000)
server(ctx, { publicUrl: env('PUBLIC_URL'), payoutKey, proxyHops: Number(process.env.PROXY_HOPS ?? 0), stripePublishableKey: kind === 'stripe' ? env('STRIPE_PUBLISHABLE_KEY') : undefined })
  .listen(port, () => console.log(`BlackPay (${kind}) on ${port}`))

/** Runs a job again only after the last run has finished. */
function every(ms: number, job: () => Promise<unknown>) {
  const tick = () => job().catch((error) => console.error(error)).finally(() => setTimeout(tick, ms))
  setTimeout(tick, ms)
}
every(5_000, () => deliver(db))
every(10_000, () => sendMail(db, mailer))
every(60_000, () => reportTax(ctx))
every(60_000, () => settlePendingRefunds(ctx))
every(60_000, async () => {
  for (const d of await rows(db, 'select provider_payment_id from duplicate_payments where not refunded limit 20'))
    await refundDuplicate(ctx, d.provider_payment_id)
})
every(3_600_000, () => noticeRenewals(ctx))
every(60_000, () => renewDue(ctx))
every(3_600_000, async () => {
  if (policy.payout.daysOfMonth.includes(new Date().getUTCDate())) await buildPayouts(ctx)
})
