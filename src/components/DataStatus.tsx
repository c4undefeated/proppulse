import { AlertTriangle, CircleDashed, FlaskConical, Radio, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useData } from '../context/DataContext';
import { absTime } from '../lib/freshness';
import { cn } from '../lib/cn';

/** Customer-facing status: a simple source/freshness signal, not an infrastructure dashboard. */
export function DataStatusChip() {
  const { demo, fallbackReason, dataset, fresh } = useData();
  const [open, setOpen] = useState(false);
  const f = fresh(dataset.generatedAt);
  const delayed = !demo && !fallbackReason && (f.kind === 'stale' || f.kind === 'unknown');
  const tone = fallbackReason
    ? 'border-neg/35 bg-neg/10 text-neg'
    : demo
      ? 'border-warn/35 bg-warn/10 text-warn'
      : delayed
        ? 'border-warn/35 bg-warn/10 text-warn'
        : 'border-pos/35 bg-pos/10 text-pos';
  const Icon = demo ? FlaskConical : delayed || fallbackReason ? CircleDashed : Radio;
  const label = fallbackReason ? 'Offline' : demo ? 'Demo' : delayed ? 'Delayed' : 'Live';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn('inline-flex h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-colors hover:brightness-110 sm:px-3', tone)}
        aria-haspopup="dialog"
        aria-label={`Data status: ${label}. Open details`}
      >
        <Icon size={13} strokeWidth={2.4} aria-hidden />
        <span>{label}</span>
      </button>
      {open && <DataStatusSheet onClose={() => setOpen(false)} />}
    </>
  );
}

/** Short customer-facing explanation. Detailed provider and data-quality diagnostics stay internal. */
export function DataStatusSheet({ onClose }: { onClose: () => void }) {
  const { from, demo, fallbackReason, dataset, fresh, reload } = useData();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const f = fresh(dataset.generatedAt);
  const offline = !!fallbackReason;
  const delayed = !demo && !offline && (f.kind === 'stale' || f.kind === 'unknown');
  const label = offline ? 'Offline' : demo ? 'Demo data' : delayed ? 'Delayed' : 'Live';
  const description = offline
    ? 'PropPulse could not load its live data feed. The board is showing demo data, not current sportsbook prices.'
    : demo
      ? 'This is sample data for exploring PropPulse. It is not live sportsbook data.'
      : delayed
        ? 'PropPulse is connected to its live data store, but the latest odds may be out of date.'
        : 'Live player props and odds are loaded from PropPulse’s data feed.';

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="data-status-title">
      <div className="absolute inset-0 animate-fade-in bg-ink/70 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div className="relative w-full max-w-sm animate-sheet-in rounded-bento border border-white/10 bg-elevated/95 p-5 shadow-pop backdrop-blur-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Data status</p>
            <h2 id="data-status-title" className="mt-1 font-display text-lg font-semibold">{label}</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close data status"><X size={16} /></button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-muted">{description}</p>
        {!demo && !offline && (
          <div className="mt-4 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3">
            <p className="eyebrow">Latest odds update</p>
            <p className="mt-1 text-sm font-semibold num">{dataset.generatedAt ? absTime(dataset.generatedAt) : 'Waiting for first sync'}</p>
          </div>
        )}
        {fallbackReason && <p className="mt-3 break-words text-xs text-muted">Connection detail: {fallbackReason}</p>}

        <div className="mt-5 flex gap-2">
          <button className="pill pill-idle" onClick={reload}>Refresh data</button>
          <button className="pill pill-volt" onClick={onClose}>Done</button>
        </div>
        <span className="sr-only">{from}</span>
      </div>
    </div>
  );
}

/** Page-level notice under the top bar: demo mode, API fallback, or stale live data. */
export function DataBanner() {
  const { demo, fallbackReason, dataset, fresh, empty } = useData();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('proppulse.demo-banner') === '1';
    } catch {
      return false;
    }
  });
  const [details, setDetails] = useState(false);
  const f = fresh(dataset.generatedAt);

  let tone = '';
  let body: ReactNode = null;
  let dismissible = false;
  if (fallbackReason) {
    tone = 'border-neg/30 bg-neg/10 text-rose-100';
    body = (
      <>
        <strong className="font-semibold text-neg">Can't reach the PropPulse API.</strong> Showing the built-in <strong>demo</strong> dataset — nothing here is live.
      </>
    );
  } else if (demo) {
    if (dismissed) return null;
    dismissible = true;
    tone = 'border-warn/25 bg-warn/[0.08] text-amber-100/90';
    body = (
      <>
        <strong className="font-semibold text-warn">Demo mode.</strong> Odds, lines, stats and injuries are simulated for product preview — not live sportsbook data.
      </>
    );
  } else if (!empty && (f.kind === 'stale' || f.kind === 'unknown')) {
    tone = 'border-neg/30 bg-neg/10 text-rose-100';
    body = (
      <>
        <strong className="font-semibold text-neg">Odds may be out of date.</strong> {f.detail}
      </>
    );
  } else {
    return null;
  }

  return (
    <>
      <div role="status" className={cn('mb-5 flex items-start gap-3 rounded-3xl border px-4 py-3 text-sm leading-snug', tone)}>
        {demo || fallbackReason ? <FlaskConical size={16} className="mt-0.5 shrink-0" aria-hidden /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />}
        <p className="min-w-0 flex-1">
          {body}{' '}
          <button className="font-semibold underline decoration-current/40 underline-offset-2 hover:decoration-current" onClick={() => setDetails(true)}>
            Details
          </button>
        </p>
        {dismissible && (
          <button
            className="-m-1 grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-white/10"
            aria-label="Hide demo notice for this visit"
            onClick={() => {
              setDismissed(true);
              try {
                sessionStorage.setItem('proppulse.demo-banner', '1');
              } catch {
                /* ignore */
              }
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>
      {details && <DataStatusSheet onClose={() => setDetails(false)} />}
    </>
  );
}
