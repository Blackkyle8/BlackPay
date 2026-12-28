import { createHmac, timingSafeEqual } from 'node:crypto'
import { AppError } from '../util.ts'
import type { PaymentProvider, PaymentRequest, PaymentResult, ProviderEvent } from './types.ts'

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
    if (!response.ok) throw new AppError('provider_error', '결제사 요청이 실패했어요. 잠시 뒤 다시 해 주세요', 502)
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

  async refund(paymentId: string, amountCents: number, idempotencyKey: string) {
    const refund = await this.call('POST', 'refunds', { payment_intent: paymentId, amount: String(amountCents) }, idempotencyKey)
    return { refundId: refund.id as string }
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
      case 'charge.dispute.created':
        return { id: event.id, type: 'dispute.opened', disputeId: object.id, paymentId: object.payment_intent, amountCents: object.amount }
      case 'charge.dispute.closed':
        return { id: event.id, type: 'dispute.closed', disputeId: object.id, won: object.status === 'won' }
      default:
        return { id: event.id, type: 'ignored' }
    }
  }

  async tax(amountCents: number, country: string) {
    const calculation = await this.call('POST', 'tax/calculations', {
      currency: 'usd', 'line_items[0][amount]': String(amountCents), 'line_items[0][reference]': 'item',
      'line_items[0][tax_code]': 'txcd_10000000',
      'customer_details[address][country]': country, 'customer_details[address_source]': 'billing',
    })
    return calculation.tax_amount_exclusive as number
  }
}
