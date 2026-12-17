/** C1: a signed-in member without access is never sent straight to checkout. */
import { describe, expect, it } from 'vitest';
import { membershipAction } from '../../src/lib/auth';

const base = {
  status: 'canceled',
  checkoutUrl: 'https://whop.com/checkout/x',
  membershipCheckedAt: null as string | null,
  membershipCheckFailed: false,
  refreshAvailable: true,
};

describe('membershipAction', () => {
  it('no Whop check yet → Refresh first, no checkout', () => {
    const a = membershipAction(base);
    expect(a.primary).toBe('refresh');
    expect(a.showCheckout).toBe(false);
  });
  it('Whop confirmed no membership → checkout, Refresh still offered', () => {
    const a = membershipAction({ ...base, membershipCheckedAt: '2026-12-17T10:00:00Z' });
    expect(a.primary).toBe('checkout');
    expect(a.showCheckout).toBe(true);
    expect(a.showRefresh).toBe(true);
  });
  it('Whop check failed → Refresh is primary, checkout second with a caution', () => {
    const a = membershipAction({ ...base, membershipCheckedAt: '2026-12-17T10:00:00Z', membershipCheckFailed: true });
    expect(a.primary).toBe('refresh');
    expect(a.showCheckout).toBe(true);
    expect(a.message).toMatch(/already paid/i);
  });
  it('past_due → update payment, never checkout', () => {
    const a = membershipAction({ ...base, status: 'past_due', membershipCheckedAt: '2026-12-17T10:00:00Z' });
    expect(a.primary).toBe('update_payment');
    expect(a.showCheckout).toBe(false);
  });
  it('Whop API not configured → checkout as before (nothing to reconcile against)', () => {
    const a = membershipAction({ ...base, refreshAvailable: false });
    expect(a.primary).toBe('checkout');
    expect(a.showRefresh).toBe(false);
  });
});
