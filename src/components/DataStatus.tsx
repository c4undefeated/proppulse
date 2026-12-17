import { AlertTriangle, CheckCircle2, CircleDashed, Database, FlaskConical, Radio, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useData } from '../context/DataContext';
import type { ProviderStatus } from '../data/types';
import { absTime, relTime } from '../lib/freshness';
import { cn } from '../lib/cn';

const SOURCE_LABEL = {
  'bundled-mock': 'Demo data (built into the app)',
  'api-mock': 'Demo data (served by the PropPulse API)',
  'api-mysql': 'Live database (synced from data providers)',
} as const;

const STATE_STYLE: Record<ProviderStatus['state'], { label: string; cls: string; icon: typeof CheckCircle2 }> = {
  integrated: { label: 'Connected', cls: 'text-pos', icon: CheckCircle2 },
  'not-configured': { label: 'No credentials', cls: 'text-slate-400', icon: CircleDashed },
  'awaiting-docs': { label: 'Awaiting official API docs', cls: 'text-warn', icon: CircleDashed },
  demo: { label: 'Simulated', cls: 'text-warn', icon: FlaskConical },
};

/** Compact top-bar chip: demo / live / stale. Opens the full status sheet. */
export function DataStatusChip() {
  const { demo, fallbackReason, dataset, fresh, status } = useData();
  const [open, setOpen] = useState(false);
  const f = fresh(dataset.generatedAt);
  const dq = !demo ? status?.dataQuality?.level : undefined;
  const tone = fallbackReason
    ? 'border-neg/40 bg-neg/10 text-neg'
    : demo
      ? 'border-warn/35 bg-warn/10 text-warn'
      : f.kind === 'stale' || f.kind === 'unknown' || dq === 'error'
        ? 'border-neg/40 bg-neg/10 text-neg'
        : dq === 'warn'
          ? 'border-warn/35 bg-warn/10 text-warn'
          : 'border-pos/35 bg-pos/10 text-pos';
  const Icon = demo ? FlaskConical : f.kind === 'stale' || dq === 'error' || dq === 'warn' ? AlertTriangle : Radio;
  const text = fallbackReason ? 'Offline · Demo' : demo ? 'Demo data' : dataset.generatedAt ? `Live · ${relTime(dataset.generatedAt)}` : 'Live · no data';
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn('inline-flex h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-colors hover:brightness-110 sm:px-3', tone)}
        aria-haspopup="dialog"
        aria-label={`Data status: ${text}${dq === 'error' || dq === 'warn' ? ', data issues detected' : ''}. Open details`}
      >
        <Icon size={13} strokeWidth={2.4} aria-hidden />
        <span className="hidden sm:inline">{text}</span>
        <span className="sm:hidden">{demo ? 'Demo' : 'Live'}</span>
      </button>
      {open && <DataStatusSheet onClose={() => setOpen(false)} />}
    </>
  );
}

export function DataStatusSheet({ onClose }: { onClose: () => void }) {
  const { from, demo, fallbackReason, dataset, status, staleMinutes, fresh, reload } = useData();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const f = fresh(dataset.generatedAt);
  const providers: ProviderStatus[] = status?.providers ?? [];

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="data-status-title">
      <div className="absolute inset-0 animate-fade-in bg-ink/70 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div className="relative max-h-[85vh] w-full max-w-lg animate-sheet-in overflow-y-auto rounded-bento border border-white/10 bg-elevated/95 p-5 shadow-pop backdrop-blur-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Data status</p>
            <h2 id="data-status-title" className="mt-1 font-display text-lg font-semibold">
              {SOURCE_LABEL[from]}
            </h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close data status">
            <X size={16} />
          </button>
        </div>

        {fallbackReason && (
          <div className="mt-4 rounded-2xl border border-neg/30 bg-neg/10 p-3 text-sm text-rose-100">
            <p className="font-semibold">The PropPulse API couldn't be reached.</p>
            <p className="mt-1 text-rose-100/80">You're seeing the built-in demo dataset instead. Nothing on screen is live.</p>
            <p className="mt-2 break-words font-mono text-[11px] text-rose-100/70">{fallbackReason}</p>
          </div>
        )}

        {demo ? (
          <div className="mt-4 rounded-2xl border border-warn/25 bg-warn/[0.08] p-3 text-sm leading-relaxed text-amber-100/90">
            <p className="font-semibold text-warn">Demo mode</p>
            Players, game logs, odds, line movement, injuries and matchup ranks are <strong>simulated</strong> from a fixed seed so the product can be explored. They are not live sportsbook
            prices or real statistics and must not be used to place bets.
          </div>
        ) : (
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="bento-inset p-3">
              <dt className="eyebrow">Newest odds</dt>
              <dd className="mt-1 font-semibold num">{dataset.generatedAt ? absTime(dataset.generatedAt) : 'Nothing synced yet'}</dd>
              <dd className={cn('text-xs', f.kind === 'stale' ? 'text-neg' : 'text-muted')}>{f.label}</dd>
            </div>
            <div className="bento-inset p-3">
              <dt className="eyebrow">Stale after</dt>
              <dd className="mt-1 font-semibold num">{staleMinutes} min</dd>
              <dd className="text-xs text-muted">Older prices are flagged</dd>
            </div>
          </dl>
        )}

        {!demo && status?.dataQuality && (
          <div className="mt-5">
            <p className="eyebrow mb-2">Data checks</p>
            {status.dataQuality.issues.length ? (
              <ul className="space-y-1.5">
                {status.dataQuality.issues.map((i) => (
                  <li key={`${i.code}:${i.sport ?? ''}`} className={cn('flex items-start gap-2 rounded-2xl px-3 py-2 text-sm', i.severity === 'error' ? 'bg-neg/10 text-rose-100' : 'bg-warn/[0.08] text-amber-100/90')}>
                    <AlertTriangle size={14} className={cn('mt-0.5 shrink-0', i.severity === 'error' ? 'text-neg' : 'text-warn')} aria-hidden />
                    <span>
                      <span className="font-semibold">{i.sport ? `${i.sport}: ` : ''}{i.title}</span>
                      {i.count > 0 && <span className="text-xs opacity-80 num"> · {i.count}</span>}
                    </span>
                  </li>
                ))}
                <li className="px-1 text-xs text-muted">Props with stale prices or a player/game mismatch are flagged and left out of Edge and EV rankings.</li>
              </ul>
            ) : status.dataQuality.level === 'unknown' ? (
              <p className="text-sm text-muted">The data checks could not run just now.</p>
            ) : (
              <p className="inline-flex items-center gap-1.5 text-sm text-pos">
                <CheckCircle2 size={14} aria-hidden /> No missing or stale data detected.
              </p>
            )}
          </div>
        )}

        <div className="mt-5">
          <p className="eyebrow mb-2">Providers</p>
          {providers.length ? (
            <ul className="space-y-2">
              {providers.map((p) => {
                const st = STATE_STYLE[p.state];
                const SIcon = st.icon;
                return (
                  <li key={p.key} className="bento-inset flex items-start gap-3 p-3">
                    <Database size={16} className="mt-0.5 shrink-0 text-slate-400" aria-hidden />
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{p.label}</span>
                        <span className={cn('inline-flex items-center gap-1 text-xs font-semibold', st.cls)}>
                          <SIcon size={12} aria-hidden /> {st.label}
                        </span>
                      </div>
                      <p className="text-xs text-muted">{p.role}</p>
                      {p.state === 'integrated' && (
                        <p className="mt-1 text-xs text-slate-400 num">
                          Last success: {p.lastSuccessAt ? `${absTime(p.lastSuccessAt)} (${relTime(p.lastSuccessAt)})` : 'never'}
                          {p.lastStatus && p.lastStatus !== 'ok' ? ` · last run: ${p.lastStatus}` : ''}
                        </p>
                      )}
                      {p.note && <p className="mt-1 text-xs text-slate-400">{p.note}</p>}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">
              {from === 'bundled-mock' ? 'Provider status comes from the PropPulse API, which this build is not using.' : 'The API did not report provider status.'}
            </p>
          )}
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          <button className="pill pill-idle" onClick={reload}>
            Reload data
          </button>
        </div>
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
