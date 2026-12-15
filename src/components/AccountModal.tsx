import { CalendarClock, CreditCard, ExternalLink, LogOut, ShieldCheck, UserRound, X } from 'lucide-react';
import { useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { fmtDate, signOut, statusLabel } from '../lib/auth';
import { cn } from '../lib/cn';

/** The account sheet opened from the top bar: membership status, dates, manage / cancel, sign out. */
export function AccountModal({ onClose }: { onClose: () => void }) {
  const { me } = useAuth();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  if (!me) return null;
  const trial = me.status === 'trialing';
  const ending = me.cancelAtPeriodEnd || me.status === 'canceled';
  const dateLabel = trial ? (ending ? 'Trial ends' : 'Trial ends · first charge') : ending ? 'Access ends' : 'Renews';
  const date = trial ? (me.trialEndsAt ?? me.currentPeriodEnd) : me.currentPeriodEnd;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="account-title">
      <div className="absolute inset-0 animate-fade-in bg-ink/70 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div className="relative max-h-[85vh] w-full max-w-md animate-sheet-in overflow-y-auto rounded-bento border border-white/10 bg-elevated/95 p-5 shadow-pop backdrop-blur-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Account</p>
            <h2 id="account-title" className="mt-1 truncate font-display text-lg font-semibold">
              {me.email || 'Signed in with Whop'}
            </h2>
          </div>
          <button className="icon-btn shrink-0" onClick={onClose} aria-label="Close account">
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 space-y-2">
          <div className="bento-inset flex items-center gap-3 p-3">
            <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-full', me.isAdmin ? 'bg-accent/15 text-accent' : me.active ? 'bg-pos/15 text-pos' : 'bg-neg/15 text-neg')}>
              {me.isAdmin ? <ShieldCheck size={17} /> : <UserRound size={17} />}
            </span>
            <div className="min-w-0">
              <p className="text-[11px] text-muted">{me.isAdmin ? 'Access' : 'Membership'}</p>
              <p className="text-sm font-semibold">{statusLabel(me)}</p>
            </div>
          </div>
          {!me.isAdmin && (
            <div className="bento-inset flex items-center gap-3 p-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.05] text-slate-300">
                <CalendarClock size={17} />
              </span>
              <div>
                <p className="text-[11px] text-muted">{dateLabel}</p>
                <p className="text-sm font-semibold num">{fmtDate(date)}</p>
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-col gap-2">
          {me.isAdmin ? (
            <a className="pill pill-violet justify-center" href="./#/admin">
              <ShieldCheck size={15} /> Owner control panel
            </a>
          ) : (
            <a className="pill pill-idle justify-center" href={me.manageUrl} target="_blank" rel="noopener noreferrer">
              <CreditCard size={15} /> Manage subscription / cancel <ExternalLink size={13} className="opacity-60" />
            </a>
          )}
          <button className="pill pill-ghost justify-center" onClick={() => void signOut()}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
        {!me.isAdmin && (
          <p className="mt-4 text-[11px] leading-relaxed text-muted">
            Billing, payment methods and cancellation are handled by Whop. Changes show up here within a minute.
          </p>
        )}
      </div>
    </div>
  );
}
