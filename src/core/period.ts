/** One month or year later, keeping the day of month the subscription started on. */
export function addPeriod(from: Date, interval: 'month' | 'year', anchorDay: number): Date {
  const year = from.getUTCFullYear() + (interval === 'year' ? 1 : 0)
  const month = from.getUTCMonth() + (interval === 'month' ? 1 : 0)
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(anchorDay, last), from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds()))
}
