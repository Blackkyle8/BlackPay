import { test } from 'node:test'
import assert from 'node:assert/strict'
import { overNewSellerCap, platformFee, splitSale } from './policy.ts'

const since = new Date('2027-01-01T00:00:00Z')

test('fee is 7% plus 50 cents', () => {
  assert.equal(platformFee(5000), 400)
  assert.equal(platformFee(1000), 120)
  assert.equal(platformFee(30), 30)
  assert.throws(() => platformFee(10.5))
})

test('a sale by a new seller is held 30 days with a 10% reserve', () => {
  const s = splitSale({ totalCents: 5500, taxCents: 500, soldAt: new Date('2027-02-01T00:00:00Z'), sellerSince: since })
  assert.equal(s.platformFee, 435)
  assert.equal(s.sellerReserve, 457)
  assert.equal(s.sellerHeld, 4108)
  assert.equal(s.receivable, s.taxPayable + s.platformFee + s.sellerHeld + s.sellerReserve)
  assert.equal(s.heldUntil.toISOString(), '2027-03-03T00:00:00.000Z')
  assert.equal(s.reserveUntil.toISOString(), '2027-07-31T00:00:00.000Z')
})

test('after 90 days the hold is 13 days and there is no reserve', () => {
  const s = splitSale({ totalCents: 5000, taxCents: 0, soldAt: new Date('2027-06-01T00:00:00Z'), sellerSince: since })
  assert.equal(s.sellerReserve, 0)
  assert.equal(s.sellerHeld, 4600)
  assert.equal(s.heldUntil.toISOString(), '2027-06-14T00:00:00.000Z')
})

test('the monthly cap applies to new sellers only', () => {
  assert.equal(overNewSellerCap(999_000, 2000, since, new Date('2027-02-01T00:00:00Z')), true)
  assert.equal(overNewSellerCap(999_000, 2000, since, new Date('2027-08-01T00:00:00Z')), false)
})

test('an order that cannot cover tax and fee is refused', () => {
  assert.throws(() => splitSale({ totalCents: 40, taxCents: 10, soldAt: since, sellerSince: since }))
})
