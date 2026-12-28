import * as accounts from './core/accounts.ts'
import { completePayment, createCheckout, startPayment, type Context } from './core/sales.ts'
import { one } from './db.ts'
import type { FakeProvider } from './providers/fake.ts'

/** Once: an operator, an approved seller with two products, and two sales. */
export async function seedDemo(ctx: Context, password: string) {
  if (ctx.provider.name !== 'fake' || (await one(ctx.db, `select 1 from users where email = 'admin@demo.blackpay'`))) return
  const user = async (email: string) => {
    const id = await accounts.signUp(ctx.db, email, password)
    await ctx.db.query('update users set email_verified = true where id = $1', [id])
    return id
  }
  const admin = await user('admin@demo.blackpay')
  await ctx.db.query('update users set is_admin = true where id = $1', [admin])
  const seller = await accounts.applySeller(ctx.db, await user('seller@demo.blackpay'),
    { name: '예시 가게', website: 'https://shop.example', description: '시연용 SaaS' })
  await accounts.reviewSeller(ctx.db, seller, 'approved', '', admin)
  const products = [
    await accounts.createProduct(ctx.db, seller, { name: '월간 이용권', amountCents: 1000, interval: 'month' }),
    await accounts.createProduct(ctx.db, seller, { name: '평생 라이선스', amountCents: 4900 }),
  ]
  for (const [i, product] of products.entries()) {
    const checkout = await createCheckout(ctx, seller, { priceId: product.priceId })
    const { payment } = await startPayment(ctx, checkout.id, { email: `buyer${i + 1}@demo.blackpay`, country: i ? 'DE' : 'KR' })
    ;(ctx.provider as FakeProvider).succeed(payment.paymentId)
    await completePayment(ctx, payment.paymentId)
  }
}
