import { API_BASE } from './dataSource';
import { isStandalone } from './pwa';

/** GET /api/me.php: who is signed in. Cookies are HTTP-only; the app only ever sees this summary. */
export interface Me {
  ok: boolean;
  authenticated: boolean;
  /** Can read PropPulse data: an active / trialing Whop membership, or the owner. */
  active: boolean;
  isAdmin: boolean;
  email: string | null;
  /** Whop membership status (trialing, active, past_due, canceled, …), "admin", or null. */
  status: string | null;
  cancelAtPeriodEnd: boolean;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  checkoutUrl: string | null;
  manageUrl: string;
  signInAvailable: boolean;
  /** When Whop's API was last asked about this member (ISO UTC), or null. */
  membershipCheckedAt: string | null;
  /** The last Whop check failed: the stored membership was kept, access may be out of date. */
  membershipCheckFailed: boolean;
  /** Whop was asked during this very request (an inactive-looking member is re-checked). */
  reconciled: boolean;
  /** A signed-in Whop member can press "Refresh membership" (the Whop API is configured). */
  refreshAvailable: boolean;
}

export const SIGNED_OUT: Me = {
  ok: true,
  authenticated: false,
  active: false,
  isAdmin: false,
  email: null,
  status: null,
  cancelAtPeriodEnd: false,
  trialEndsAt: null,
  currentPeriodEnd: null,
  checkoutUrl: null,
  manageUrl: 'https://whop.com/hub',
  signInAvailable: false,
  membershipCheckedAt: null,
  membershipCheckFailed: false,
  reconciled: false,
  refreshAvailable: false,
};

/** Fired by fetchJson when an API answers 401: the session ended, re-check who is signed in. */
export const UNAUTHORIZED_EVENT = 'pp:unauthorized';

export async function fetchMe(): Promise<Me> {
  const res = await fetch(`${API_BASE}/me.php`, { headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) throw new Error(`me.php → HTTP ${res.status}`);
  const me = (await res.json()) as Me;
  return { ...SIGNED_OUT, ...me };
}

/** POST /api/membership-refresh.php: re-read this member's memberships from Whop (≤ once / 10 min). */
export interface RefreshResult {
  ok: boolean;
  active: boolean;
  status: string;
  checked: boolean;
  result: 'updated' | 'rate_limited' | 'whop_error' | 'not_configured';
  membershipCheckedAt: string | null;
  retryAfter: number;
}

export async function refreshMembership(): Promise<RefreshResult> {
  const res = await fetch(`${API_BASE}/membership-refresh.php`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`membership-refresh.php → HTTP ${res.status}`);
  return (await res.json()) as RefreshResult;
}

/**
 * What a signed-in member without access is offered. A paying customer is never sent straight
 * to checkout: checkout appears only once Whop itself has been asked (me.membershipCheckedAt) and
 * that check succeeded. If Whop could not be reached, Refresh membership comes first and checkout
 * is shown second with an "already paid?" caution.
 */
export type MembershipAction = {
  primary: 'refresh' | 'checkout' | 'update_payment' | 'none';
  showCheckout: boolean;
  showRefresh: boolean;
  message: string;
};

export function membershipAction(me: Pick<Me, 'status' | 'checkoutUrl' | 'membershipCheckedAt' | 'membershipCheckFailed' | 'refreshAvailable'>): MembershipAction {
  const verified = !me.refreshAvailable || (me.membershipCheckedAt !== null && !me.membershipCheckFailed);
  if (me.status === 'past_due') {
    return {
      primary: 'update_payment',
      showCheckout: false,
      showRefresh: me.refreshAvailable,
      message: 'Your last payment did not go through. Update your payment method on Whop, then tap Refresh membership.',
    };
  }
  if (!verified) {
    return {
      primary: 'refresh',
      showCheckout: !!me.checkoutUrl && me.membershipCheckFailed,
      showRefresh: true,
      message: me.membershipCheckFailed
        ? "We couldn't confirm your membership with Whop just now. If you've already paid, tap Refresh membership; don't buy it again."
        : 'Checking your membership with Whop…',
    };
  }
  return {
    primary: me.checkoutUrl ? 'checkout' : 'none',
    showCheckout: !!me.checkoutUrl,
    showRefresh: me.refreshAvailable,
    message: 'Whop shows no active PropPulse membership on this account. Just renewed? Tap Refresh membership.',
  };
}

/** Members-only API responses the service worker kept for offline use: removed on sign-out. */
export async function clearApiCache(): Promise<void> {
  if (!('caches' in window)) return;
  try {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) if (new URL(req.url).pathname.includes('/api/')) await cache.delete(req);
    }
  } catch {
    /* best effort */
  }
}

export async function signOut(): Promise<void> {
  await clearApiCache();
  if (isStandalone()) {
    // Show the existing onboarding carousel again when the installed PWA returns signed out.
    try {
      window.localStorage.removeItem('pp:pwa-onboarding-v1');
    } catch {
      /* best effort: sign-out must still proceed */
    }
  }
  window.location.href = `${API_BASE}/logout.php${isStandalone() ? '?pwa=1' : ''}`;
}

export const signInUrl = () => `${API_BASE}/whop-login.php`;

/** The PropPulse status label for a membership. */
export function statusLabel(me: Pick<Me, 'isAdmin' | 'status' | 'cancelAtPeriodEnd' | 'active'>): string {
  if (me.isAdmin) return 'Owner / Admin';
  switch (me.status) {
    case 'trialing':
      return me.cancelAtPeriodEnd ? 'Free trial · ends without renewing' : 'Free trial';
    case 'active':
      return me.cancelAtPeriodEnd ? 'Active · cancels at period end' : 'Active';
    case 'past_due':
      return 'Payment past due';
    case 'canceled':
      return 'Canceled';
    case 'expired':
      return 'Expired';
    case null:
    case 'inactive':
      return 'No membership';
    default:
      return me.status ? me.status[0].toUpperCase() + me.status.slice(1).replace(/_/g, ' ') : 'No membership';
  }
}

export const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
