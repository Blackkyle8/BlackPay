export interface PaymentRequest {
  amountCents: number
  email: string
  /** Save the card for later renewals. */
  save: boolean
  idempotencyKey: string
  metadata: Record<string, string>
}

export interface PaymentResult {
  paymentId: string
  status: 'succeeded' | 'processing' | 'failed' | 'open'
  clientSecret?: string
  customerId?: string
  methodId?: string
  amountCents: number
  metadata: Record<string, string>
}

export type ProviderEvent =
  | { id: string; type: 'payment.succeeded'; paymentId: string }
  | { id: string; type: 'dispute.opened'; disputeId: string; paymentId: string; amountCents: number }
  | { id: string; type: 'dispute.closed'; disputeId: string; won: boolean }
  | { id: string; type: 'ignored' }

export interface PaymentProvider {
  name: 'fake' | 'stripe'
  createPayment(request: PaymentRequest): Promise<PaymentResult>
  /** The provider's own record. Webhooks are never trusted on their body alone. */
  getPayment(paymentId: string): Promise<PaymentResult>
  chargeSaved(request: PaymentRequest & { customerId: string; methodId: string }): Promise<PaymentResult>
  refund(paymentId: string, amountCents: number, idempotencyKey: string): Promise<{ refundId: string }>
  /** Throws when the signature is wrong. */
  parseWebhook(body: string, signature: string): ProviderEvent
  /** Tax to add on top of a price for a buyer in this country. */
  tax(amountCents: number, country: string): Promise<number>
}
