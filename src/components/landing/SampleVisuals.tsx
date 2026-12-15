import { FlaskConical, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import { BOOKS } from '../../data/constants';
import { fmtNum, fmtOdds, fmtPct } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import type { Sample } from '../../lib/landingSample';
import { BookDot } from '../ui/BookBadge';
import { EdgeRing } from '../ui/EdgeRing';
import { MiniBars } from '../ui/MiniBars';

/** Every landing visual is built from the demo dataset: say so on each one. */
export function SampleTag({ className }: { className?: string }) {
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border border-warn/30 bg-warn/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-warn', className)}
      title="Sample built from PropPulse's demo dataset: simulated stats and prices, not live odds"
    >
      <FlaskConical size={10} strokeWidth={2.5} aria-hidden /> Sample data
    </span>
  );
}

const sideWord = (s: Sample) => (s.side === 'over' ? 'Over' : 'Under');

export function HitTiles({ s, compact = false }: { s: Sample; compact?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {(
        [
          ['L5', s.l5],
          ['L10', s.l10],
          ['L20', s.l20],
        ] as const
      ).map(([k, h]) => (
        <div key={k} className={cn('bento-inset text-center', compact ? 'px-1.5 py-1.5' : 'px-2 py-2')}>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{k}</p>
          <p className={cn('font-display font-semibold num', compact ? 'text-base' : 'text-lg', h.rate >= 0.6 ? 'text-pos' : h.rate < 0.45 ? 'text-neg' : 'text-text')}>{fmtPct(h.rate)}</p>
          <p className="text-[10px] text-muted num">
            {h.hits}/{h.total}
          </p>
        </div>
      ))}
    </div>
  );
}

export function OddsRow({ s, max = 3 }: { s: Sample; max?: number }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {s.odds.slice(0, max).map((o) => (
        <span
          key={o.book}
          className={cn('inline-flex items-center gap-1.5 rounded-full border px-1.5 py-1 pr-2.5 text-xs font-semibold num', o.book === s.best.book ? 'border-accent/40 bg-accent/[0.1] text-accent' : 'border-white/[0.08] bg-white/[0.03] text-slate-300')}
          title={`${BOOKS[o.book].name} ${sideWord(s)} ${o.line}`}
        >
          <BookDot book={o.book} className="h-5 min-w-5 text-[8px]" />
          {fmtOdds(o.price)}
        </span>
      ))}
    </div>
  );
}

function TrendIcon({ s }: { s: Sample }) {
  const d = s.trend.direction;
  const Icon = d === 'up' ? TrendingUp : d === 'down' ? TrendingDown : Minus;
  return <Icon size={13} className={d === 'up' ? 'text-pos' : d === 'down' ? 'text-neg' : 'text-muted'} aria-hidden />;
}

/** The hero preview: one sample prop with hit rates, Edge Score, prices and recent form. */
export function SamplePropPreview({ s }: { s: Sample }) {
  return (
    <div className="bento p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="eyebrow">Player Lab preview</p>
        <SampleTag />
      </div>

      <div className="mt-3 flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/[0.06] font-display text-sm font-semibold text-slate-300" aria-hidden>
          {s.sport}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{s.playerLabel}</p>
          <p className="truncate text-xs text-muted">
            {sideWord(s)} <span className="font-semibold text-text num">{fmtNum(s.line)}</span> {s.marketLabel}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-center">
          <EdgeRing score={s.edge.score} size="sm" showLabel={false} />
          <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted">Edge</span>
        </div>
      </div>

      <div className="mt-3">
        <HitTiles s={s} compact />
      </div>

      <div className="mt-3 flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted">
            Last 10 <TrendIcon s={s} />
          </p>
          <MiniBars values={s.recent} line={s.line} side={s.side} height={34} />
        </div>
        <div className="shrink-0 text-right text-[11px] text-muted">
          <p>
            L5 avg <span className="font-semibold text-text num">{s.trend.l5Avg !== null ? fmtNum(s.trend.l5Avg) : '—'}</span>
          </p>
          <p>
            L20 avg <span className="font-semibold text-text num">{s.trend.l20Avg !== null ? fmtNum(s.trend.l20Avg) : '—'}</span>
          </p>
        </div>
      </div>

      <div className="mt-3 border-t border-white/[0.06] pt-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{sideWord(s)} prices</p>
          {s.fair !== null && (
            <p className="text-[11px] text-muted">
              Pinnacle fair <span className="font-semibold text-text num">{fmtPct(s.fair, 1)}</span>
            </p>
          )}
        </div>
        <div className="mt-1.5">
          <OddsRow s={s} />
        </div>
      </div>
    </div>
  );
}

/** Edge Score with its three parts (the same breakdown the Player Lab shows). */
export function EdgeParts({ s }: { s: Sample }) {
  const parts = [
    ['Hit rate', s.edge.hitPts, 45],
    ['Matchup', s.edge.matchupPts, 30],
    ['Price value', s.edge.valuePts, 25],
  ] as const;
  return (
    <div className="flex items-center gap-3">
      <EdgeRing score={s.edge.score} size="md" />
      <div className="min-w-0 flex-1 space-y-1.5">
        {parts.map(([k, v, max]) => (
          <div key={k}>
            <div className="flex justify-between text-[11px]">
              <span className="text-muted">{k}</span>
              <span className="font-semibold num">
                {Math.round(v)}/{max}
              </span>
            </div>
            <div className="mt-0.5 h-1.5 rounded-full bg-white/[0.06]">
              <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(4, (v / max) * 100)}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Prices for one side at every book, against Pinnacle's no-vig fair probability. */
export function EvCompare({ s }: { s: Sample }) {
  const dec = (a: number) => (a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a));
  return (
    <div className="space-y-1.5">
      {s.odds.slice(0, 4).map((o) => {
        const ev = s.fair !== null ? s.fair * dec(o.price) - 1 : null;
        return (
          <div key={o.book} className="flex items-center gap-2 text-xs">
            <BookDot book={o.book} className="h-5 min-w-5 text-[8px]" />
            <span className="flex-1 text-slate-300">{BOOKS[o.book].name}</span>
            <span className="w-12 text-right font-semibold num">{fmtOdds(o.price)}</span>
            <span className={cn('w-14 text-right font-semibold num', ev === null ? 'text-muted' : ev > 0 ? 'text-pos' : 'text-slate-400')}>
              {ev === null ? '—' : `${ev > 0 ? '+' : ''}${fmtPct(ev, 1)}`}
            </span>
          </div>
        );
      })}
      {s.fair !== null && (
        <p className="pt-1 text-[11px] text-muted">
          EV vs. Pinnacle no-vig fair {fmtPct(s.fair, 1)} on {sideWord(s)} {fmtNum(s.line)}
        </p>
      )}
    </div>
  );
}

/** The live leg meter as the slip shows it, at a sample mid-game value. */
export function LiveMeterSample({ s }: { s: Sample }) {
  const value = Math.max(1, Math.round(s.line * 0.72));
  const pct = Math.min(100, (value / s.line) * 100);
  return (
    <div className="space-y-2.5">
      <div>
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold">
            {sideWord(s)} {fmtNum(s.line)} {s.marketLabel}
          </span>
          <span className="font-semibold text-teal num">
            {value} / {fmtNum(s.line)} · Live
          </span>
        </div>
        <div className="mt-1.5 h-2 rounded-full bg-white/[0.06]">
          <div className="h-full rounded-full bg-teal" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <div>
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold">Leg settled</span>
          <span className="font-semibold text-pos">Hit</span>
        </div>
        <div className="mt-1.5 h-2 rounded-full bg-pos" />
      </div>
    </div>
  );
}

export function ParlaySample({ s }: { s: Sample }) {
  if (!s.parlay) return null;
  const p = s.parlay;
  return (
    <div className="space-y-1.5 text-xs">
      {p.legs.map((l, i) => (
        <div key={i} className="flex items-center justify-between gap-2">
          <span className="truncate text-slate-300">
            Leg {i + 1} · {l.text}
          </span>
          <span className="font-semibold num">{fmtPct(l.p)}</span>
        </div>
      ))}
      <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-1.5">
        <span className="text-muted">If independent</span>
        <span className="font-semibold text-slate-400 num">{fmtPct(p.independent, 1)}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted">Same-game correlation ×{fmtNum(p.lift, 2)}</span>
        <span className="font-display text-base font-semibold text-accent num">{fmtPct(p.adjusted, 1)}</span>
      </div>
    </div>
  );
}

const RES_CLS = { W: 'bg-pos/20 text-pos', L: 'bg-neg/20 text-neg', D: 'bg-white/[0.08] text-slate-300' } as const;

export function FormSample({ s }: { s: Sample }) {
  if (!s.form) return null;
  const f = s.form;
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted">Last 5</span>
        <span className="flex gap-1">
          {f.last5.map((r, i) => (
            <span key={i} className={cn('grid h-5 w-5 place-items-center rounded-md text-[10px] font-bold', RES_CLS[r])}>
              {r}
            </span>
          ))}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-muted">Last {f.summary.games}</span>
        <span className="font-semibold num">
          {f.summary.w}-{f.summary.l} · {f.summary.streak}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-muted">Avg score</span>
        <span className="font-semibold num">
          {fmtNum(f.summary.pf, 1)}–{fmtNum(f.summary.pa, 1)}
        </span>
      </div>
      {f.meetings > 0 && (
        <div className="flex items-center justify-between">
          <span className="text-muted">Head to head</span>
          <span className="font-semibold num">
            {f.record} in {f.meetings}
          </span>
        </div>
      )}
    </div>
  );
}
