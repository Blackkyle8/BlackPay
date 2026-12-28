import { buildPayouts } from './core/payouts.ts'
import type { Context } from './core/sales.ts'
import { renewDue } from './core/subscriptions.ts'
import { deliver } from './core/webhooks.ts'
import policy from '../config/policy.json' with { type: 'json' }
import { connect } from './db.ts'
import { server } from './http/server.ts'
import { migrate } from './migrate.ts'
import { FakeProvider } from './providers/fake.ts'
import { StripeProvider } from './providers/stripe.ts'

function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

const db = connect(env('DATABASE_URL'))
await migrate(db)
// The provider is named on purpose: a missing key must never fall back to test money.
const kind = env('PROVIDER')
if (kind !== 'fake' && kind !== 'stripe') throw new Error('PROVIDER is fake or stripe')
const provider = kind === 'fake' ? new FakeProvider() : new StripeProvider(env('STRIPE_SECRET_KEY'), env('STRIPE_WEBHOOK_SECRET'))
const ctx: Context = { db, provider, now: () => new Date() }
const port = Number(process.env.PORT ?? 3000)
server(ctx, { publicUrl: env('PUBLIC_URL'), stripePublishableKey: kind === 'stripe' ? env('STRIPE_PUBLISHABLE_KEY') : undefined })
  .listen(port, () => console.log(`BlackPay (${kind}) on ${port}`))

/** Runs a job again only after the last run has finished. */
function every(ms: number, job: () => Promise<unknown>) {
  const tick = () => job().catch((error) => console.error(error)).finally(() => setTimeout(tick, ms))
  setTimeout(tick, ms)
}
every(5_000, () => deliver(db))
every(60_000, () => renewDue(ctx))
every(3_600_000, async () => {
  if (policy.payout.daysOfMonth.includes(new Date().getUTCDate())) await buildPayouts(ctx)
})
