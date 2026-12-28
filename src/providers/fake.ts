import type { PaymentProvider, PaymentRequest, PaymentResult } from './types.ts'

// Test stand-in: no money, no network. The tax rates are made up for testing.
const TEST_TAX: Record<string, number> = { KR: 10, DE: 19, GB: 20, JP: 10 }

export class FakeProvider implements PaymentProvider {
  name = 'fake' as const
  payments = new Map<string, PaymentResult>()
  private keys = new Map<string, string>()
  /** Set to make the next saved-card charges fail. */
  decline = false

  private make(request: PaymentRequest, status: PaymentResult['status']): PaymentResult {
    const known = this.keys.get(request.idempotencyKey)
    if (known) return this.payments.get(known)!
    const paymentId = `fake_pay_${request.idempotencyKey}`
    const result: PaymentResult = {
      paymentId, status, amountCents: request.amountCents, metadata: request.metadata,
      clientSecret: `${paymentId}_secret`,
      customerId: request.save ? `fake_cus_${request.email}` : undefined,
      methodId: request.save ? 'fake_card' : undefined,
    }
    this.payments.set(paymentId, result)
    if (status !== 'failed') this.keys.set(request.idempotencyKey, paymentId)
    return result
  }

  async createPayment(request: PaymentRequest) {
    return this.make(request, 'open')
  }

  /** What the buyer pressing the test pay button does. */
  succeed(paymentId: string) {
    const payment = this.payments.get(paymentId)
    if (payment) payment.status = 'succeeded'
  }

  async getPayment(paymentId: string) {
    const payment = this.payments.get(paymentId)
    if (!payment) throw new Error(`unknown payment ${paymentId}`)
    return payment
  }

  async chargeSaved(request: PaymentRequest) {
    return this.make(request, this.decline ? 'failed' : 'succeeded')
  }

  async refund(_paymentId: string, _amountCents: number, idempotencyKey: string) {
    return { refundId: `fake_refund_${idempotencyKey}` }
  }

  parseWebhook(): never {
    throw new Error('the fake provider sends no webhooks')
  }

  async tax(amountCents: number, country: string) {
    return Math.round((amountCents * (TEST_TAX[country] ?? 0)) / 100)
  }
}
