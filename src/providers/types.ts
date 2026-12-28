export interface TaxLocation { country: string; postal?: string; region?: string }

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
  | { id: string; type: 'refund.created'; refundId: string; paymentId: string; amountCents: number; reference?: string }
  | { id: string; type: 'refund.failed'; refundId: string; reference?: string }
  | { id: string; type: 'dispute.opened'; disputeId: string; paymentId: string; amountCents: number }
  | { id: string; type: 'dispute.closed'; disputeId: string; won: boolean }
  | { id: string; type: 'ignored' }

export interface PaymentProvider {
  name: 'fake' | 'stripe'
  createPayment(request: PaymentRequest): Promise<PaymentResult>
  /** The provider's own record. Webhooks are never trusted on their body alone. */
  getPayment(paymentId: string): Promise<PaymentResult>
  chargeSaved(request: PaymentRequest & { customerId: string; methodId: string }): Promise<PaymentResult>
  /** `reference` names our refund; it is also the idempotency key. */
  refund(paymentId: string, amountCents: number, reference: string): Promise<{ refundId: string }>
  /** A refund already made for this reference, for after the provider forgot the key. */
  findRefund(paymentId: string, reference: string): Promise<{ refundId: string } | undefined>
  cancelPayment(paymentId: string): Promise<void>
  /** An earlier charge for this invoice that went through or is still going. */
  findInvoicePayment(customerId: string, invoiceId: string): Promise<PaymentResult | undefined>
  /** Saving a new card for later charges. */
  createSetup(customerId: string): Promise<{ setupId: string; clientSecret: string }>
  /** A new customer whose card is saved without being charged, for a free trial. */
  createTrialSetup(email: string, idempotencyKey: string): Promise<{ setupId: string; clientSecret: string; customerId: string }>
  getSetup(setupId: string): Promise<{ succeeded: boolean; customerId?: string; methodId?: string }>
  /** Records a tax calculation as a sale, so it appears in the tax reports. */
  recordTax(calculationId: string, reference: string): Promise<{ taxTransaction: string }>
  reverseTax(taxTransaction: string, taxCents: number, amountCents: number, reference: string): Promise<void>
  /** Throws when the signature is wrong. */
  parseWebhook(body: string, signature: string): ProviderEvent
  /** Tax to add on top of a price for a buyer in this country. */
  tax(amountCents: number, location: TaxLocation): Promise<{ amount: number; calculationId: string }>
}
