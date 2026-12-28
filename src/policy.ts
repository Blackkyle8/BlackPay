import policy from '../config/policy.json' with { type: 'json' }

const DAY = 86_400_000

/** Our fee on one order, in cents. Never more than the order itself. */
export function platformFee(totalCents: number): number {
  assertCents(totalCents)
  const percent = Math.round((totalCents * policy.price.percent) / 100)
  return Math.min(totalCents, percent + policy.price.fixedCents)
}

export interface SaleEntry {
  receivable: number
  taxPayable: number
  platformFee: number
  sellerHeld: number
  sellerReserve: number
  /** When the held amount and the reserve become payable. */
  heldUntil: Date
  reserveUntil: Date
}

/** Splits one sale into ledger amounts. `total` includes tax. */
export function splitSale(input: { totalCents: number; taxCents: number; soldAt: Date; sellerSince: Date }): SaleEntry {
  const { totalCents, taxCents, soldAt, sellerSince } = input
  assertCents(totalCents)
  assertCents(taxCents)
  const fee = platformFee(totalCents)
  const net = totalCents - taxCents - fee
  if (net < 0) throw new RangeError('order is too small to cover tax and fee')
  const isNew = soldAt.getTime() - sellerSince.getTime() < policy.newSeller.periodDays * DAY
  const terms = isNew ? policy.newSeller : policy.seller
  const reserve = Math.round((net * terms.reservePercent) / 100)
  return {
    receivable: totalCents,
    taxPayable: taxCents,
    platformFee: fee,
    sellerHeld: net - reserve,
    sellerReserve: reserve,
    heldUntil: new Date(soldAt.getTime() + terms.holdDays * DAY),
    reserveUntil: new Date(soldAt.getTime() + (isNew ? policy.newSeller.reserveDays : terms.holdDays) * DAY),
  }
}

/** True when the new-seller monthly cap would be passed by this order. */
export function overNewSellerCap(monthSoFarCents: number, orderCents: number, sellerSince: Date, now: Date): boolean {
  const isNew = now.getTime() - sellerSince.getTime() < policy.newSeller.periodDays * DAY
  return isNew && monthSoFarCents + orderCents > policy.newSeller.monthlyCapCents
}

function assertCents(value: number): void {
  if (!Number.isInteger(value) || value < 0) throw new RangeError(`not a whole number of cents: ${value}`)
}
