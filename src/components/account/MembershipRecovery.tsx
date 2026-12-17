import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { membershipAction, refreshMembership, statusLabel, type Me } from '../../lib/auth';

const ago = (iso: string | null) => {
  if (!iso) return null;
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return min < 1 ? 'just now' : min === 1 ? '1 minute ago' : min < 60 ? `${min} minutes ago` : `${Math.round(min / 60)} h ago`;
};

/**
 * A signed-in member without access: what Whop says, a "Refresh membership" button (re-checks
 * Whop, at most once per 10 minutes) and, only once Whop has confirmed there is no membership,
 * the checkout link. `layout` matches the surrounding screen (stacked in the app, inline on the
 * landing page).
 */
export function MembershipRecovery({ me, layout, checkoutLabel = 'Start or renew membership' }: { me: Me; layout: 'stacked' | 'inline'; checkoutLabel?: string }) {
  const { refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const action = membershipAction(me);
  const checked = ago(me.membershipCheckedAt);

  const onRefresh = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await refreshMembership();
      if (r.result === 'rate_limited') setNote(`Whop was checked ${ago(r.membershipCheckedAt) ?? 'recently'}. You can check again in ${Math.ceil(r.retryAfter / 60)} min.`);
      else if (r.result === 'whop_error') setNote("Whop didn't answer. Please try again in a few minutes.");
      else if (!r.active) setNote('Whop still shows no active membership on this account.');
      await refresh();
    } catch {
      setNote("Couldn't reach PropPulse. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const refreshBtn = action.showRefresh && (
    <button
      className={`pill ${action.primary === 'refresh' ? 'pill-volt' : 'pill-ghost'} ${layout === 'stacked' ? 'h-12 justify-center text-base' : ''}`}
      onClick={() => void onRefresh()}
      disabled={busy}
      data-refresh-membership
    >
      <RefreshCw size={16} className={busy ? 'animate-spin' : ''} /> {busy ? 'Checking with Whop…' : 'Refresh membership'}
    </button>
  );
  const payBtn = action.primary === 'update_payment' && (
    <a className={`pill pill-volt ${layout === 'stacked' ? 'h-12 justify-center text-base' : ''}`} href={me.manageUrl} target="_blank" rel="noopener noreferrer">
      Update payment
    </a>
  );
  const checkoutBtn = action.showCheckout && me.checkoutUrl && (
    <a
      className={`pill ${action.primary === 'checkout' ? 'pill-volt' : 'pill-ghost'} ${layout === 'stacked' ? 'h-12 justify-center text-base' : ''}`}
      href={me.checkoutUrl}
      target="_blank"
      rel="noopener noreferrer"
      data-checkout
    >
      {checkoutLabel}
    </a>
  );
  const ordered = action.primary === 'checkout' ? [checkoutBtn, refreshBtn] : [payBtn, refreshBtn, checkoutBtn];

  return (
    <div className={layout === 'inline' ? 'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between' : ''} data-membership-recovery>
      <div>
        <p className="eyebrow">Signed in{me.email ? ` as ${me.email}` : ''}</p>
        <p className="mt-1 font-display text-base font-semibold">Membership: {statusLabel(me)}</p>
        <p className="mt-1 text-sm text-muted">{action.message}</p>
        {checked && <p className="mt-1 text-xs text-slate-500">Checked with Whop {checked}.</p>}
        {note && (
          <p role="status" className="mt-1 text-xs text-amber-200/90">
            {note}
          </p>
        )}
      </div>
      <div className={layout === 'stacked' ? 'mt-4 flex flex-col gap-2' : 'flex shrink-0 flex-wrap gap-2'}>{ordered.map((el, i) => el && <span key={i} className="contents">{el}</span>)}</div>
    </div>
  );
}
