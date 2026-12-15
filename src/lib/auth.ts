import { API_BASE } from './dataSource';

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
};

/** Fired by fetchJson when an API answers 401: the session ended, re-check who is signed in. */
export const UNAUTHORIZED_EVENT = 'pp:unauthorized';

export async function fetchMe(): Promise<Me> {
  const res = await fetch(`${API_BASE}/me.php`, { headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) throw new Error(`me.php → HTTP ${res.status}`);
  const me = (await res.json()) as Me;
  return { ...SIGNED_OUT, ...me };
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
  window.location.href = `${API_BASE}/logout.php`;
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
