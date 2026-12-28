import type { PaymentProvider, PaymentRequest, PaymentResult, TaxLocation } from './types.ts'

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

  taxRecords: string[] = []
  private setups = new Map<string, string>()

  async findInvoicePayment(_customerId: string, invoiceId: string) {
    return [...this.payments.values()].find((p) => p.metadata.invoice_id === invoiceId && p.status !== 'failed')
  }

  async createSetup(customerId: string) {
    const setupId = `fake_seti_${this.setups.size + 1}`
    this.setups.set(setupId, customerId)
    return { setupId, clientSecret: `${setupId}_secret` }
  }

  async createTrialSetup(email: string) {
    const customerId = `fake_cus_${email}`
    return { ...(await this.createSetup(customerId)), customerId }
  }

  async getSetup(setupId: string) {
    const customerId = this.setups.get(setupId)
    return { succeeded: !!customerId, customerId, methodId: 'fake_card_new' }
  }

  async recordTax(_calculationId: string, reference: string) {
    this.taxRecords.push(`sale:${reference}`)
    return { taxTransaction: `fake_tax_${reference}` }
  }

  async reverseTax(_taxTransaction: string, taxCents: number, _amountCents: number, reference: string) {
    this.taxRecords.push(`reversal:${reference}:${taxCents}`)
  }

  refunds = new Map<string, { paymentId: string; amountCents: number }>()

  async refund(paymentId: string, amountCents: number, reference: string) {
    this.refunds.set(reference, { paymentId, amountCents })
    return { refundId: `fake_refund_${reference}` }
  }

  async findRefund(_paymentId: string, reference: string) {
    return this.refunds.has(reference) ? { refundId: `fake_refund_${reference}` } : undefined
  }

  async cancelPayment(paymentId: string) {
    const payment = this.payments.get(paymentId)
    if (payment) payment.status = 'failed'
  }

  parseWebhook(): never {
    throw new Error('the fake provider sends no webhooks')
  }

  async tax(amountCents: number, { country }: TaxLocation) {
    return { amount: Math.round((amountCents * (TEST_TAX[country] ?? 0)) / 100), calculationId: `fake_calc_${country}_${amountCents}` }
  }
}
