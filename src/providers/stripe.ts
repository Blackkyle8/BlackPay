import { createHmac, timingSafeEqual } from 'node:crypto'
import { AppError } from '../util.ts'
import type { PaymentProvider, PaymentRequest, PaymentResult, ProviderEvent, TaxLocation } from './types.ts'

/** Stripe over its REST API. Not yet run against a real Stripe account. */
export class StripeProvider implements PaymentProvider {
  name = 'stripe' as const
  private key: string
  private webhookSecret: string
  private fetch: typeof fetch

  constructor(key: string, webhookSecret: string, fetcher: typeof fetch = fetch) {
    this.key = key
    this.webhookSecret = webhookSecret
    this.fetch = fetcher
  }

  private async call(method: string, path: string, form?: Record<string, string>, idempotencyKey?: string): Promise<any> {
    const response = await this.fetch(`https://api.stripe.com/v1/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.key}`,
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
    })
    const body: any = await response.json()
    // A declined card is an answer, not a failure of the call.
    if (!response.ok && body.error?.payment_intent) return body.error.payment_intent
    if (!response.ok) {
      // Rejected means the request itself is refused: sending it again will not help.
      const rejected = [400, 402, 404].includes(response.status) && body.error?.type !== 'idempotency_error'
      throw new AppError(rejected ? 'provider_rejected' : 'provider_error', '결제사 요청이 실패했어요. 잠시 뒤 다시 해 주세요', 502)
    }
    return body
  }

  private result(intent: any): PaymentResult {
    const status = intent.status === 'succeeded' ? 'succeeded'
      : intent.status === 'processing' ? 'processing'
      : intent.status === 'canceled' || intent.last_payment_error ? 'failed' : 'open'
    return {
      paymentId: intent.id, status, clientSecret: intent.client_secret,
      customerId: intent.customer ?? undefined, methodId: intent.payment_method ?? undefined,
      amountCents: intent.amount, metadata: intent.metadata ?? {},
    }
  }

  private form(request: PaymentRequest): Record<string, string> {
    const form: Record<string, string> = {
      amount: String(request.amountCents), currency: 'usd', receipt_email: request.email,
    }
    for (const [name, value] of Object.entries(request.metadata)) form[`metadata[${name}]`] = value
    return form
  }

  async createPayment(request: PaymentRequest) {
    const form = { ...this.form(request), 'automatic_payment_methods[enabled]': 'true' }
    if (request.save) {
      const customer = await this.call('POST', 'customers', { email: request.email }, `${request.idempotencyKey}-cus`)
      Object.assign(form, { customer: customer.id, setup_future_usage: 'off_session' })
    }
    return this.result(await this.call('POST', 'payment_intents', form, request.idempotencyKey))
  }

  async getPayment(paymentId: string) {
    return this.result(await this.call('GET', `payment_intents/${encodeURIComponent(paymentId)}`))
  }

  async chargeSaved(request: PaymentRequest & { customerId: string; methodId: string }) {
    const form = {
      ...this.form(request), customer: request.customerId, payment_method: request.methodId,
      off_session: 'true', confirm: 'true',
    }
    return this.result(await this.call('POST', 'payment_intents', form, request.idempotencyKey))
  }

  async refund(paymentId: string, amountCents: number, reference: string) {
    const refund = await this.call('POST', 'refunds', {
      payment_intent: paymentId, amount: String(amountCents), 'metadata[blackpay_refund]': reference,
    }, reference)
    return { refundId: refund.id as string }
  }

  async findRefund(paymentId: string, reference: string) {
    const list = await this.call('GET', `refunds?limit=100&payment_intent=${encodeURIComponent(paymentId)}`)
    const found = list.data.find((r: any) => r.metadata?.blackpay_refund === reference && r.status !== 'failed')
    return found ? { refundId: found.id as string } : undefined
  }

  async cancelPayment(paymentId: string) {
    await this.call('POST', `payment_intents/${encodeURIComponent(paymentId)}/cancel`, {})
  }

  async findInvoicePayment(customerId: string, invoiceId: string) {
    const list = await this.call('GET', `payment_intents?limit=100&customer=${encodeURIComponent(customerId)}`)
    const found = list.data.find((i: any) => i.metadata?.invoice_id === invoiceId && ['succeeded', 'processing'].includes(i.status))
    return found ? this.result(found) : undefined
  }

  async createSetup(customerId: string) {
    const setup = await this.call('POST', 'setup_intents', { customer: customerId, usage: 'off_session', 'automatic_payment_methods[enabled]': 'true' })
    return { setupId: setup.id as string, clientSecret: setup.client_secret as string }
  }

  async createTrialSetup(email: string, idempotencyKey: string) {
    const customer = await this.call('POST', 'customers', { email }, `${idempotencyKey}-cus`)
    return { ...(await this.createSetup(customer.id)), customerId: customer.id as string }
  }

  async getSetup(setupId: string) {
    const setup = await this.call('GET', `setup_intents/${encodeURIComponent(setupId)}`)
    return { succeeded: setup.status === 'succeeded', customerId: setup.customer ?? undefined, methodId: setup.payment_method ?? undefined }
  }

  async recordTax(calculationId: string, reference: string) {
    const made = await this.call('POST', 'tax/transactions/create_from_calculation', { calculation: calculationId, reference }, `tax_${reference}`)
    return { taxTransaction: made.id as string }
  }

  async reverseTax(taxTransaction: string, taxCents: number, amountCents: number, reference: string) {
    await this.call('POST', 'tax/transactions/create_reversal', {
      original_transaction: taxTransaction, reference, mode: 'partial', flat_amount: String(-amountCents),
    }, `taxrev_${reference}`)
    void taxCents // Stripe splits the flat amount into price and tax itself.
  }

  parseWebhook(body: string, signature: string, now = Date.now()): ProviderEvent {
    const parts = signature.split(',').map((p) => p.split('='))
    const time = parts.find(([k]) => k === 't')?.[1]
    const expected = createHmac('sha256', this.webhookSecret).update(`${time}.${body}`).digest()
    const valid = parts.some(([k, v]) => k === 'v1' && v?.length === 64 && timingSafeEqual(Buffer.from(v, 'hex'), expected))
    if (!valid || Math.abs(now / 1000 - Number(time)) > 300) throw new AppError('bad_signature', 'bad signature', 401)
    const event = JSON.parse(body)
    const object = event.data.object
    switch (event.type) {
      case 'payment_intent.succeeded':
        return { id: event.id, type: 'payment.succeeded', paymentId: object.id }
      case 'refund.created':
        return { id: event.id, type: 'refund.created', refundId: object.id, paymentId: object.payment_intent, amountCents: object.amount, reference: object.metadata?.blackpay_refund }
      case 'refund.failed':
        return { id: event.id, type: 'refund.failed', refundId: object.id, reference: object.metadata?.blackpay_refund }
      // Only a dispute that takes money is booked. An inquiry (warning_*) does not.
      case 'charge.dispute.funds_withdrawn':
        return { id: event.id, type: 'dispute.opened', disputeId: object.id, paymentId: object.payment_intent, amountCents: object.amount }
      case 'charge.dispute.closed':
        return ['won', 'lost'].includes(object.status)
          ? { id: event.id, type: 'dispute.closed', disputeId: object.id, won: object.status === 'won' }
          : { id: event.id, type: 'ignored' }
      default:
        return { id: event.id, type: 'ignored' }
    }
  }

  async tax(amountCents: number, location: TaxLocation) {
    const calculation = await this.call('POST', 'tax/calculations', {
      currency: 'usd', 'line_items[0][amount]': String(amountCents), 'line_items[0][reference]': 'item',
      'line_items[0][tax_code]': 'txcd_10000000',
      'customer_details[address][country]': location.country, 'customer_details[address_source]': 'billing',
      ...(location.postal ? { 'customer_details[address][postal_code]': location.postal } : {}),
      ...(location.region ? { 'customer_details[address][state]': location.region } : {}),
    })
    return { amount: calculation.tax_amount_exclusive as number, calculationId: calculation.id as string }
  }
}
