/**
 * @param {{currency?:string,periodKind?:string,periodStart?:string|null,periodEnd?:string|null}[]} accounts
 */
export function comparableBillingPeriods(accounts) {
  if (accounts.length < 2) return true;
  const first = accounts[0];
  if (!first.currency || !first.periodKind || !first.periodStart) return false;
  if (!first.periodEnd && first.periodKind !== 'calendar-mtd') return false;
  return accounts.every(row => row.currency === first.currency && row.periodKind === first.periodKind &&
    row.periodStart === first.periodStart && (row.periodEnd ?? null) === (first.periodEnd ?? null));
}
