import * as accounts from './core/accounts.ts'
import { completePayment, createCheckout, startPayment, type Context } from './core/sales.ts'
import { one } from './db.ts'
import { addFile, createAffiliate, createDiscount, saveStore } from './core/offers.ts'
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

/** Things to look at for the store, trial, discount, file and affiliate screens. Once. */
export async function seedOffers(ctx: Context) {
  const seller = await one(ctx.db, `select s.id from sellers s join users u on u.id = s.owner_id
    where u.email = 'seller@demo.blackpay' and s.slug is null`)
  if (ctx.provider.name !== 'fake' || !seller || await one(ctx.db, `select 1 from sellers where slug = 'demo'`)) return
  await saveStore(ctx.db, seller.id, { slug: 'demo', intro: 'BlackPay로 파는 예시 가게예요.', on: true })
  const ebook = await accounts.createProduct(ctx.db, seller.id, { name: '전자책', description: '내려받는 파일 상품 예시', amountCents: 900 })
  await addFile(ctx.db, seller.id, ebook.productId, { name: 'example.txt', bytes: Buffer.from('BlackPay 예시 파일이에요.\n') })
  const pro = await accounts.createProduct(ctx.db, seller.id, { name: 'Pro 요금제', description: '7일 무료 체험 후 결제', amountCents: 1500, interval: 'month', trialDays: 7 })
  await accounts.addPrice(ctx.db, seller.id, pro.productId, { amountCents: 15000, interval: 'year' })
  await createDiscount(ctx.db, seller.id, { code: 'WELCOME10', percent: 10 })
  await createAffiliate(ctx.db, seller.id, { name: '예시 파트너', email: 'partner@demo.blackpay', percent: 20 })
}
